import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool } from '@/lib/db'
import { canAccessProject, getAssignedProjectIds } from '@/lib/project-access'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const querySchema = z.object({
  project_id: z.coerce.number().int().positive().optional(),
  weeks: z.coerce.number().int().refine((value) => value === 12 || value === 24, {
    message: 'weeks must be 12 or 24',
  }).default(12),
})

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'budget.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    

    const parsed = querySchema.safeParse({
      project_id: request.nextUrl.searchParams.get('project_id') ?? undefined,
      weeks: request.nextUrl.searchParams.get('weeks') ?? 12,
    })
    if (!parsed.success) {
      return NextResponse.json({ success: false, message: 'project_id must be positive and weeks must be 12 or 24' }, { status: 400 })
    }
    const { project_id: projectId, weeks } = parsed.data
    if (projectId !== undefined && !(await canAccessProject(user, projectId))) return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    const assignedProjectIds = await getAssignedProjectIds(user)

    const result = await pool.query(
      `WITH bounds AS (
         SELECT date_trunc('week', CURRENT_DATE)::date AS current_week,
                (date_trunc('week', CURRENT_DATE)::date - (($2::integer - 1) * 7)) AS first_week
       ), weeks AS (
         SELECT generate_series(b.first_week, b.current_week, interval '7 days')::date AS week_start
         FROM bounds b
       ), selected_projects AS (
         SELECT id, name, budget FROM projects
         WHERE tenant_id = $1 AND ($3::integer IS NULL OR id = $3)
           AND ($4::integer[] IS NULL OR id = ANY($4::integer[]))
       ), planned AS (
         SELECT a.project_id, a.week_start, SUM(a.allocation_hours) AS planned_hours
         FROM allocations a
         JOIN selected_projects p ON p.id = a.project_id
         CROSS JOIN bounds b
         WHERE a.tenant_id = $1
           AND a.week_start BETWEEN b.first_week AND b.current_week
         GROUP BY a.project_id, a.week_start
       ), actual AS (
         SELECT t.project_id, t.week_start, SUM(t.hours) AS actual_hours
         FROM weekly_time_entries t
         JOIN selected_projects p ON p.id = t.project_id
         CROSS JOIN bounds b
         WHERE t.tenant_id = $1 AND t.status = 'approved'
           AND t.week_start BETWEEN b.first_week AND b.current_week
         GROUP BY t.project_id, t.week_start
       )
       SELECT p.id AS project_id, p.name AS project_name, p.budget,
              TO_CHAR(w.week_start, 'YYYY-MM-DD') AS week_start,
              COALESCE(pl.planned_hours, 0) AS planned_hours,
              COALESCE(a.actual_hours, 0) AS actual_hours
       FROM selected_projects p
       CROSS JOIN weeks w
       LEFT JOIN planned pl ON pl.project_id = p.id AND pl.week_start = w.week_start
       LEFT JOIN actual a ON a.project_id = p.id AND a.week_start = w.week_start
       ORDER BY p.name, w.week_start`,
      [user.tenantId, weeks, projectId ?? null, assignedProjectIds],
    )

    if (projectId !== undefined && result.rowCount === 0) {
      const exists = await pool.query(
        `SELECT 1 FROM projects WHERE tenant_id = $1 AND id = $2`,
        [user.tenantId, projectId],
      )
      if (!exists.rowCount) return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      weeks: result.rows,
      range_weeks: weeks,
      period_start: result.rows[0]?.week_start ?? null,
      period_end: result.rows.length ? result.rows[result.rows.length - 1].week_start : null,
      actuals_basis: 'approved_weekly_time_entries_only',
    })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Plan vs actual GET error:', error)
    return NextResponse.json({ success: false, message: 'Failed to load plan vs actual data' }, { status: 500 })
  }

  })
}
