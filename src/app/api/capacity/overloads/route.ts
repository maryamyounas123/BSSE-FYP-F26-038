
import { withRequestTenant, getAuthUser } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { getCapacitySnapshots, mondayOfDate } from '@/lib/capacity'
import { getAssignedEmployeeIds } from '@/lib/project-access'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const querySchema = z.object({
  start_date: z.string().date(),
  weeks: z.coerce.number().int().min(1).max(12).default(12),
})

const DEFAULT_RULES = {
  warning_threshold: 90,
  critical_threshold: 120,
  consecutive_weeks: 1,
  enabled: true,
}

function addSevenDays(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`)
  date.setUTCDate(date.getUTCDate() + 7)
  return date.toISOString().slice(0, 10)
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

      const parsed = querySchema.safeParse({
        start_date: request.nextUrl.searchParams.get('start_date'),
        weeks: request.nextUrl.searchParams.get('weeks') ?? 12,
      })

      if (
        !parsed.success ||
        mondayOfDate(parsed.data.start_date) !== parsed.data.start_date
      ) {
        return NextResponse.json(
          { message: 'A valid Monday start_date is required' },
          { status: 400 },
        )
      }

      const { start_date, weeks } = parsed.data

      return await runWithTenantDbContext(user.tenantId, async () => {
        const weekStarts = Array.from({ length: weeks }, (_, index) => {
          const date = new Date(`${start_date}T00:00:00.000Z`)
          date.setUTCDate(date.getUTCDate() + index * 7)
          return date.toISOString().slice(0, 10)
        })

        const [rulesResult, assignedEmployeeIds] = await Promise.all([
          pool.query(
            `SELECT warning_threshold, critical_threshold, consecutive_weeks, enabled
             FROM overload_rules
             WHERE tenant_id = $1`,
            [user.tenantId],
          ),
          getAssignedEmployeeIds(user),
        ])

        const snapshots = await getCapacitySnapshots(
          pool,
          user.tenantId,
          weekStarts,
          assignedEmployeeIds ?? undefined,
        )

        const storedRules = rulesResult.rows[0]

        const rules = storedRules
          ? {
              warning_threshold: Number(storedRules.warning_threshold),
              critical_threshold: Number(storedRules.critical_threshold),
              consecutive_weeks: Number(storedRules.consecutive_weeks),
              enabled: Boolean(storedRules.enabled),
            }
          : DEFAULT_RULES

        if (!rules.enabled) {
          return NextResponse.json({
            success: true,
            start_date,
            weeks,
            rules,
            overloads: [],
          })
        }

        const byEmployee = new Map<number, typeof snapshots>()

        for (const snapshot of snapshots) {
          const current = byEmployee.get(snapshot.employee_id) ?? []
          current.push(snapshot)
          byEmployee.set(snapshot.employee_id, current)
        }

        const qualifying: typeof snapshots = []

        for (const employeeSnapshots of byEmployee.values()) {
          employeeSnapshots.sort((a, b) =>
            a.week_start.localeCompare(b.week_start),
          )

          let streak: typeof snapshots = []

          const flushStreak = () => {
            if (streak.length >= rules.consecutive_weeks) {
              qualifying.push(...streak)
            }

            streak = []
          }

          for (const snapshot of employeeSnapshots) {
            const utilisation = snapshot.utilization_percentage

            const meetsThreshold =
              utilisation === null ||
              utilisation > 100 ||
              utilisation >= rules.warning_threshold

            if (!meetsThreshold) {
              flushStreak()
              continue
            }

            const previous = streak[streak.length - 1]

            if (
              previous &&
              addSevenDays(previous.week_start) !== snapshot.week_start
            ) {
              flushStreak()
            }

            streak.push(snapshot)
          }

          flushStreak()
        }

        const overloads = qualifying
          .sort(
            (a, b) =>
              a.week_start.localeCompare(b.week_start) ||
              a.employee_name.localeCompare(b.employee_name),
          )
          .map((item) => ({
            ...item,
            severity:
              item.utilization_percentage === null ||
              item.utilization_percentage >= rules.critical_threshold
                ? 'critical'
                : 'warning',
          }))

        return NextResponse.json({
          success: true,
          start_date,
          weeks,
          rules,
          overloads,
        })
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Overloads GET error:', error)

      return NextResponse.json(
        { message: 'Failed to calculate overloads' },
        { status: 500 },
      )
    }
  })
}
