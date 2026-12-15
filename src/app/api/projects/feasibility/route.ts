import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, withRequestTenant } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }
    const authError = await authorizeApiRequest(request, 'projects.view')
    if (authError) return authError

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    }

    const body = await request.json()
    const startDate = String(body.start_date || new Date().toISOString().slice(0, 10)).slice(0, 10)
    const endDate = String(body.end_date || '').slice(0, 10)
    const budget = Number(body.budget || 0)
    const roles = Array.isArray(body.roles) ? body.roles : []

    return await runWithTenantDbContext(user.tenantId, async () => {
      const empRes = await pool.query(
        `SELECT e.id, e.name, COALESCE(e.role, 'General') AS role,
                COALESCE(e.weekly_capacity, 40) AS weekly_capacity,
                COALESCE(e.hourly_rate, 2500) AS hourly_rate,
                COALESCE((
                  SELECT AVG(wk_hrs) FROM (
                    SELECT SUM(a.allocation_hours) AS wk_hrs
                    FROM allocations a
                    WHERE a.tenant_id = e.tenant_id
                      AND a.employee_id = e.id
                      AND a.week_start >= $2::date
                      AND ($3 = '' OR a.week_start <= $3::date)
                    GROUP BY a.week_start
                  ) sub
                ), 0) AS avg_booked_hours
         FROM employees e
         WHERE e.tenant_id = $1`,
        [user.tenantId, startDate, endDate],
      )

      const internalPool = empRes.rows.map((r) => ({
        id: Number(r.id),
        name: String(r.name),
        role: String(r.role),
        free_hours_per_week: Math.max(0, Number(r.weekly_capacity) - Number(r.avg_booked_hours)),
        hourly_rate: Number(r.hourly_rate),
      }))

      const solverUrl = (process.env.SOLVER_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')
      const solverKey = (process.env.SOLVER_API_KEY || '').trim()

      const mlRes = await fetch(`${solverUrl}/feasibility/analyze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(solverKey ? { 'X-API-Key': solverKey } : {}),
        },
        body: JSON.stringify({
          start_date: startDate,
          end_date: endDate,
          budget,
          roles,
          internal_pool: internalPool,
        }),
        signal: AbortSignal.timeout(5000),
      })

      if (!mlRes.ok) {
        return NextResponse.json(
          { success: false, message: 'ML Feasibility service unavailable (ensure port 8000 is running)' },
          { status: 502 },
        )
      }

      const advisory = await mlRes.json()
      return NextResponse.json({ success: true, advisory })
    })
  })
}
