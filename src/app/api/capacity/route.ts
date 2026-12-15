
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { getCapacitySnapshots, mondayOfDate } from '@/lib/capacity'
import { getAssignedEmployeeIds } from '@/lib/project-access'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const querySchema = z.object({
  start_date: z.string().date().optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  weeks: z.coerce.number().int().min(1).max(24).default(12),
  team: z.string().trim().max(100).optional(),
  skill: z.string().trim().max(100).optional(),
}).refine(
  (value) => Boolean(value.start_date || value.from),
  { message: 'start_date or from is required' },
)

type CapacityStatus = 'green' | 'amber' | 'red'

function getCapacityStatus(
  utilization: number | null,
  overallocatedHours: number,
): CapacityStatus {
  if (overallocatedHours > 0 || (utilization !== null && utilization > 100)) {
    return 'red'
  }

  if (utilization !== null && utilization >= 90) {
    return 'amber'
  }

  return 'green'
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'capacity.view',
    )

    if (apiAuthorizationError) return apiAuthorizationError

    try {
      const user = await getAuthUser(request)

      if (!user) {
        return NextResponse.json(
          { message: 'Authentication required' },
          { status: 401 },
        )
      }

      return await runWithTenantDbContext(user.tenantId, async () => {
        const { searchParams } = new URL(request.url)

        const validation = querySchema.safeParse({
          start_date: searchParams.get('start_date') ?? undefined,
          from: searchParams.get('from') ?? undefined,
          to: searchParams.get('to') ?? undefined,
          weeks: searchParams.get('weeks') ?? 12,
          team: searchParams.get('team') ?? undefined,
          skill: searchParams.get('skill') ?? undefined,
        })

        if (!validation.success) {
          return NextResponse.json(
            {
              success: false,
              message: 'Valid start_date and weeks are required',
            },
            { status: 400 },
          )
        }

        const { weeks, team, skill } = validation.data
        const requestedStart =
          validation.data.from ?? validation.data.start_date!

        const start_date = mondayOfDate(requestedStart)
        const end_date = validation.data.to
        const endWeek = end_date ? mondayOfDate(end_date) : null

        if (endWeek && endWeek < start_date) {
          return NextResponse.json(
            {
              success: false,
              message: 'to must be on or after the requested start date',
            },
            { status: 400 },
          )
        }

        const resolvedWeeks = endWeek
          ? Math.floor(
              (
                Date.parse(`${endWeek}T00:00:00.000Z`) -
                Date.parse(`${start_date}T00:00:00.000Z`)
              ) / (7 * 86400000),
            ) + 1
          : weeks

        if (resolvedWeeks > 24) {
          return NextResponse.json(
            {
              success: false,
              message: 'Capacity ranges may not exceed 24 weeks',
            },
            { status: 400 },
          )
        }

        const weekStarts = Array.from(
          { length: resolvedWeeks },
          (_, index) => {
            const date = new Date(`${start_date}T00:00:00.000Z`)
            date.setUTCDate(date.getUTCDate() + index * 7)
            return date.toISOString().slice(0, 10)
          },
        )

        const assignedEmployeeIds = await getAssignedEmployeeIds(user)
        let filteredEmployeeIds = assignedEmployeeIds

        if (team || skill) {
          const people = await pool.query(
            `SELECT e.id
             FROM employees e
             WHERE e.tenant_id = $1
               AND ($2::text IS NULL OR LOWER(e.department) = LOWER($2))
               AND ($3::text IS NULL OR EXISTS (
                 SELECT 1
                 FROM employee_skills es
                 JOIN skills s ON s.id = es.skill_id
                 WHERE es.employee_id = e.id
                   AND LOWER(s.name) = LOWER($3)
               ))`,
            [user.tenantId, team || null, skill || null],
          )

          const matchingIds = people.rows.map((row) => Number(row.id))

          filteredEmployeeIds = assignedEmployeeIds === null
            ? matchingIds
            : matchingIds.filter((id) => assignedEmployeeIds.includes(id))
        }

        const snapshots = await getCapacitySnapshots(
          pool,
          user.tenantId,
          weekStarts,
          filteredEmployeeIds ?? undefined,
        )

        const groups = new Map<string, {
          week_start: string
          department: string
          employee_count: number
          total_capacity: number
          total_booked: number
          total_leave_holiday_deduction: number
          total_effective_capacity: number
          total_available: number
          overallocated_hours: number
        }>()

        for (const snapshot of snapshots) {
          const key = `${snapshot.week_start}:${snapshot.department}`

          const group = groups.get(key) ?? {
            week_start: snapshot.week_start,
            department: snapshot.department,
            employee_count: 0,
            total_capacity: 0,
            total_booked: 0,
            total_leave_holiday_deduction: 0,
            total_effective_capacity: 0,
            total_available: 0,
            overallocated_hours: 0,
          }

          group.employee_count += 1
          group.total_capacity += snapshot.weekly_capacity
          group.total_booked += snapshot.booked_hours
          group.total_leave_holiday_deduction +=
            snapshot.leave_holiday_deduction
          group.total_effective_capacity += snapshot.effective_capacity
          group.total_available += snapshot.available_hours
          group.overallocated_hours += snapshot.overallocated_hours

          groups.set(key, group)
        }

        const forecast = Array.from(groups.values())
          .sort((left, right) =>
            left.week_start.localeCompare(right.week_start) ||
            left.department.localeCompare(right.department),
          )
          .map((group) => {
            const utilization =
              group.total_effective_capacity > 0
                ? Number(
                    (
                      (group.total_booked /
                        group.total_effective_capacity) * 100
                    ).toFixed(2),
                  )
                : group.total_booked > 0
                  ? null
                  : 0

            return {
              ...group,
              utilization,
              status: getCapacityStatus(
                utilization,
                group.overallocated_hours,
              ),
            }
          })

        return NextResponse.json({
          success: true,
          start_date,
          weeks: resolvedWeeks,
          team: team ?? null,
          skill: skill ?? null,
          forecast,
        })
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Capacity forecast API error:', error)

      return NextResponse.json(
        {
          success: false,
          message: 'Failed to calculate availability forecast',
        },
        { status: 500 },
      )
    }
  })
}
