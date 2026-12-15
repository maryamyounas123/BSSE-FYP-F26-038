import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool } from '@/lib/db'
import { getCapacitySnapshots, isoDate, mondayOfDate } from '@/lib/capacity'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const querySchema = z.object({ week_start: z.string().date().optional() })

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'time_entries.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    if (user.employeeId === null) {
      return NextResponse.json({ message: 'This account is not linked to an employee profile' }, { status: 403 })
    }

    const parsed = querySchema.safeParse({ week_start: request.nextUrl.searchParams.get('week_start') ?? undefined })
    if (!parsed.success) return NextResponse.json({ message: 'Invalid week_start date' }, { status: 400 })

    const weekStart = parsed.data.week_start ?? isoDate((await pool.query(
      `SELECT date_trunc('week', CURRENT_DATE)::date AS week_start`,
    )).rows[0].week_start)
    if (mondayOfDate(weekStart) !== weekStart) {
      return NextResponse.json({ message: 'week_start must be a Monday' }, { status: 400 })
    }

    const [snapshot] = await getCapacitySnapshots(pool, user.tenantId, [weekStart], [user.employeeId])
    const allocations = await pool.query(
      `SELECT a.id, a.project_id, p.name AS project_name, a.allocation_hours,
              TO_CHAR(a.week_start, 'YYYY-MM-DD') AS week_start
       FROM allocations a
       JOIN projects p ON p.id = a.project_id AND p.tenant_id = a.tenant_id
       WHERE a.tenant_id = $1 AND a.employee_id = $2 AND a.week_start = $3::date
       ORDER BY p.name`,
      [user.tenantId, user.employeeId, weekStart],
    )
    const leave = await pool.query(
      `SELECT id, type, reason, status,
              TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
              TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
              hours_per_day
       FROM leaves
       WHERE tenant_id = $1 AND employee_id = $2
         AND start_date <= $3::date + 6 AND end_date >= $3::date
       ORDER BY start_date`,
      [user.tenantId, user.employeeId, weekStart],
    )

    return NextResponse.json({
      success: true,
      week_start: weekStart,
      employee: { id: user.employeeId, name: user.name },
      capacity: snapshot ?? null,
      allocations: allocations.rows,
      leaves: leave.rows,
    })
  } catch (error) {
    unstable_rethrow(error)
    console.error('My Week GET error:', error)
    return NextResponse.json({ message: 'Failed to load your week' }, { status: 500 })
  }

  })
}
