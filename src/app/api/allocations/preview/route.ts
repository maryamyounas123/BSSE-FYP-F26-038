import { withRequestTenant, getAuthUser, hasSameOrigin } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { pool } from '@/lib/db'
import { canAccessProject } from '@/lib/project-access'
import {
  getCapacitySnapshots,
  availableForAllocation,
  hoursForWeekInDateRange,
  isoDate,
  mondayOfDate,
  projectDateWarnings,
  weeksForDateRange,
} from '@/lib/capacity'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const previewSchema = z.object({
  employee_id: z.number().int().positive(),
  project_id: z.number().int().positive(),
  allocation_hours: z.number().positive().max(168),
  week_start: z.string().date().optional(),
  start_date: z.string().date().optional(),
  end_date: z.string().date().optional(),
  exclude_allocation_id: z.number().int().positive().optional(),
}).strict().superRefine((data, context) => {
  const hasRange = Boolean(data.start_date || data.end_date)

  if ((data.week_start && hasRange) || (!data.week_start && !(data.start_date && data.end_date))) {
    context.addIssue({
      code: 'custom',
      message: 'Provide either week_start or both start_date and end_date',
    })
  }

  if (data.start_date && data.end_date && data.end_date < data.start_date) {
    context.addIssue({
      code: 'custom',
      message: 'end_date cannot be before start_date',
    })
  }
})

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'allocations.manage')
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    try {
      const user = await getAuthUser(request)
      if (!user) {
        return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
      }

      let body: unknown

      try {
        body = await request.json()
      } catch {
        return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
      }

      const validation = previewSchema.safeParse(body)

      if (!validation.success) {
        return NextResponse.json(
          {
            message: 'Invalid allocation preview',
            errors: validation.error.flatten(),
          },
          { status: 400 },
        )
      }

      const {
        employee_id,
        project_id,
        allocation_hours,
        week_start,
        start_date,
        end_date,
        exclude_allocation_id,
      } = validation.data

      if (!(await canAccessProject(user, project_id))) {
        return NextResponse.json({ message: 'Project not found' }, { status: 404 })
      }

      if (
        (user.role === 'Team Member' || user.role === 'QA Engineer') &&
        employee_id !== user.employeeId
      ) {
        return NextResponse.json(
          { message: 'You can only preview allocations for your own employee profile' },
          { status: 403 },
        )
      }

      const weekStarts = start_date && end_date
        ? weeksForDateRange(start_date, end_date)
        : week_start
          ? [week_start]
          : []

      if (weekStarts.length > 52) {
        return NextResponse.json(
          { message: 'Date ranges may not exceed 52 weeks' },
          { status: 400 },
        )
      }

      if (weekStarts.some((week) => mondayOfDate(week) !== week)) {
        return NextResponse.json(
          { message: 'week_start must be a Monday' },
          { status: 400 },
        )
      }

      const pastWeek = await pool.query(
        `SELECT bool_or(week_start < date_trunc('week', CURRENT_DATE)::date) AS is_past
         FROM unnest($1::date[]) AS weeks(week_start)`,
        [weekStarts],
      )

      if (pastWeek.rows[0]?.is_past) {
        return NextResponse.json(
          { message: 'Bookings for past weeks are not allowed' },
          { status: 400 },
        )
      }

      const weeklyHours = weekStarts
        .map((week) => ({
          week_start: week,
          requested_hours: start_date && end_date
            ? hoursForWeekInDateRange(allocation_hours, week, start_date, end_date)
            : allocation_hours,
        }))
        .filter((week) => week.requested_hours > 0)

      if (weeklyHours.length === 0) {
        return NextResponse.json(
          { message: 'Date range must include at least one weekday' },
          { status: 400 },
        )
      }

      const validWeeks = weeklyHours.map((week) => week.week_start)

      const [employee, project, excludedAllocation, snapshots] = await Promise.all([
        pool.query(
          `SELECT id
           FROM employees
           WHERE id = $1 AND tenant_id = $2`,
          [employee_id, user.tenantId],
        ),

        pool.query(
          `SELECT id, start_date, end_date
           FROM projects
           WHERE id = $1 AND tenant_id = $2`,
          [project_id, user.tenantId],
        ),

        exclude_allocation_id
          ? pool.query(
              `SELECT week_start, allocation_hours
               FROM allocations
               WHERE id = $1
                 AND employee_id = $2
                 AND project_id = $3
                 AND tenant_id = $4`,
              [exclude_allocation_id, employee_id, project_id, user.tenantId],
            )
          : Promise.resolve({ rows: [], rowCount: 0 }),

        getCapacitySnapshots(pool, user.tenantId, validWeeks, [employee_id]),
      ])

      if (!employee.rowCount) {
        return NextResponse.json({ message: 'Employee not found' }, { status: 404 })
      }

      if (!project.rowCount) {
        return NextResponse.json({ message: 'Project not found' }, { status: 404 })
      }

      if (exclude_allocation_id && !excludedAllocation.rowCount) {
        return NextResponse.json(
          { message: 'Allocation to exclude was not found' },
          { status: 404 },
        )
      }

      const bookingStart = start_date ?? week_start!

      const bookingEnd = end_date ?? (() => {
        const date = new Date(`${week_start!}T00:00:00.000Z`)
        date.setUTCDate(date.getUTCDate() + 6)
        return date.toISOString().slice(0, 10)
      })()

      const warnings = projectDateWarnings(
        project.rows[0].start_date,
        project.rows[0].end_date,
        bookingStart,
        bookingEnd,
      )

      const sameProjectByWeek = new Map(
        excludedAllocation.rows.map((row) => [
          isoDate(row.week_start),
          Number(row.allocation_hours),
        ]),
      )

      const snapshotByWeek = new Map(
        snapshots.map((snapshot) => [snapshot.week_start, snapshot]),
      )

      const checks = weeklyHours.map((week) => {
        const currentSnapshot = snapshotByWeek.get(week.week_start)

        if (!currentSnapshot) {
          throw new Error(`Capacity snapshot missing for week ${week.week_start}`)
        }

        const bookedHours = currentSnapshot.booked_hours
        const sameProjectHours = sameProjectByWeek.get(week.week_start) ?? 0

        const availableHours = availableForAllocation(
          currentSnapshot.effective_capacity,
          bookedHours,
          sameProjectHours,
        )

        return {
          week_start: week.week_start,
          requested_hours: week.requested_hours,
          current_hours: bookedHours,
          available_hours: availableHours,
          effective_capacity: currentSnapshot.effective_capacity,
          leave_holiday_deduction: currentSnapshot.leave_holiday_deduction,
          can_allocate: week.requested_hours <= availableHours,
        }
      })

      const first = snapshotByWeek.get(weeklyHours[0].week_start)

      if (!first) {
        throw new Error('Initial capacity snapshot is missing')
      }

      return NextResponse.json({
        success: true,
        warnings,
        can_allocate: checks.every((check) => check.can_allocate),
        employee_id,
        employee_name: first.employee_name,
        project_id,
        week_start: weeklyHours.length === 1 ? weeklyHours[0].week_start : undefined,
        weekly_capacity: first.weekly_capacity,
        leave_holiday_deduction: first.leave_holiday_deduction,
        effective_capacity: first.effective_capacity,
        already_booked: first.booked_hours,
        available_hours: checks.length === 1 ? checks[0].available_hours : undefined,
        weeks: checks,
        requested_hours: allocation_hours,
        advisory: 'Availability can change before saving; the allocation endpoint rechecks capacity under lock.',
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Allocation preview error:', error)
      const detail = error instanceof Error ? error.message : String(error)

      return NextResponse.json(
        {
          success: false,
          message:
            process.env.NODE_ENV === 'production'
              ? 'Failed to preview allocation'
              : `Failed to preview allocation: ${detail}`,
        },
        { status: 500 },
      )
    }
  })
}