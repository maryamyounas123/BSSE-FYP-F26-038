import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { calculatePriorityScore } from '@/lib/demand-priority'
import { pool } from '@/lib/db'
import { canAccessProject, getAssignedProjectIds } from '@/lib/project-access'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const reportSchema = z.object({
  report_type: z.enum([
    'Weekly portfolio status',
    'Monthly executive summary',
    'Capacity forecast',
    'Project cost summary',
    'Demand ranking',
    'Delivery risk summary',
  ]),
  scope_project_id: z.number().int().positive().nullable().optional(),
  period_start: z.string().date(),
  period_end: z.string().date(),
  output_format: z.enum(['csv', 'print']),
})

export async function GET(request: NextRequest) {
    const apiAuthorizationError = await authorizeApiRequest(request, 'reports.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    
    const assignedProjectIds = await getAssignedProjectIds(user)
    const result = await pool.query(
      `SELECT r.id, r.report_type, r.scope_project_id, p.name AS project_name,
              TO_CHAR(r.period_start, 'YYYY-MM-DD') AS period_start,
              TO_CHAR(r.period_end, 'YYYY-MM-DD') AS period_end,
              r.output_format, r.generated_by, u.name AS generated_by_name, r.created_at
       FROM generated_reports r
       LEFT JOIN projects p ON p.id = r.scope_project_id AND p.tenant_id = r.tenant_id
       JOIN users u ON u.id = r.generated_by AND u.tenant_id = r.tenant_id
       WHERE r.tenant_id = $1
         AND ($2::integer[] IS NULL OR r.scope_project_id = ANY($2::integer[]) OR (r.scope_project_id IS NULL AND r.generated_by = $3))
       ORDER BY r.created_at DESC
       LIMIT 100`,
      [user.tenantId, assignedProjectIds, user.id],
    )
    return NextResponse.json({ success: true, reports: result.rows.map((row) => ({ ...row, id: String(row.id) })) })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Reports GET error:', error)
    return NextResponse.json({ success: false, message: 'Failed to load reports' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
    const apiAuthorizationError = await authorizeApiRequest(request, 'reports.create');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = reportSchema.safeParse(body)
  if (!validation.success) return NextResponse.json({ message: 'Invalid report parameters', errors: validation.error.flatten() }, { status: 400 })
  const input = validation.data
  const assignedProjectIds = await getAssignedProjectIds(user)
  if (assignedProjectIds !== null && input.scope_project_id == null) {
    return NextResponse.json({ message: 'Select one of your assigned projects for this report' }, { status: 400 })
  }
  if (input.scope_project_id != null && !(await canAccessProject(user, input.scope_project_id))) return NextResponse.json({ message: 'Project not found' }, { status: 404 })
  if (input.period_end < input.period_start) return NextResponse.json({ message: 'End date cannot be before start date' }, { status: 400 })
  try {
    const [projects, actualHours, plannedHours, requests, budgetChanges, capacity] = await Promise.all([
      pool.query(
        `SELECT p.id, p.name, p.status, TO_CHAR(p.start_date, 'YYYY-MM-DD') AS start_date,
                TO_CHAR(p.end_date, 'YYYY-MM-DD') AS end_date, p.budget
         FROM projects p
         WHERE p.tenant_id = $1 AND ($2::integer IS NULL OR p.id = $2)
           AND ($3::integer[] IS NULL OR p.id = ANY($3::integer[]))
         ORDER BY p.name`,
        [user.tenantId, input.scope_project_id ?? null, assignedProjectIds],
      ),
      pool.query(
        `SELECT t.project_id, p.name AS project_name, SUM(t.hours) AS actual_hours
         FROM weekly_time_entries t
         JOIN projects p ON p.id = t.project_id AND p.tenant_id = t.tenant_id
         WHERE t.tenant_id = $1 AND t.status = 'approved'
           AND t.week_start BETWEEN $2::date AND $3::date
           AND ($4::integer IS NULL OR t.project_id = $4)
           AND ($5::integer[] IS NULL OR t.project_id = ANY($5::integer[]))
         GROUP BY t.project_id, p.name ORDER BY p.name`,
        [user.tenantId, input.period_start, input.period_end, input.scope_project_id ?? null, assignedProjectIds],
      ),
      pool.query(
        `SELECT a.project_id, SUM(a.allocation_hours) AS planned_hours
         FROM allocations a
         WHERE a.tenant_id = $1
           AND a.week_start BETWEEN $2::date AND $3::date
           AND ($4::integer IS NULL OR a.project_id = $4)
           AND ($5::integer[] IS NULL OR a.project_id = ANY($5::integer[]))
         GROUP BY a.project_id`,
        [user.tenantId, input.period_start, input.period_end, input.scope_project_id ?? null, assignedProjectIds],
      ),
      pool.query(
        `SELECT id, title, business_value, urgency, status, budget_cap, created_at
         FROM demand_requests
         WHERE tenant_id = $1 AND $2::boolean = false
         ORDER BY created_at DESC`,
        [user.tenantId, assignedProjectIds !== null],
      ),
      pool.query(
        `SELECT status, COUNT(*)::int AS count, COALESCE(SUM(requested_amount), 0) AS requested_amount
         FROM budget_change_requests
         WHERE tenant_id = $1 AND ($2::integer IS NULL OR project_id = $2)
           AND ($3::integer[] IS NULL OR project_id = ANY($3::integer[]))
         GROUP BY status ORDER BY status`,
        [user.tenantId, input.scope_project_id ?? null, assignedProjectIds],
      ),
      pool.query(
        `SELECT COUNT(*)::int AS people_count,
                COALESCE(SUM(weekly_capacity), 0) AS weekly_capacity
         FROM employees e WHERE e.tenant_id = $1
           AND ($2::integer IS NULL OR EXISTS (
             SELECT 1 FROM allocations a
             WHERE a.tenant_id = e.tenant_id AND a.employee_id = e.id AND a.project_id = $2
           ))`,
        [user.tenantId, assignedProjectIds !== null ? input.scope_project_id ?? null : null],
      ),
    ])
    if (input.scope_project_id !== undefined && input.scope_project_id !== null && !projects.rowCount) {
      return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    }

    const plannedByProject = new Map<number, number>(
      plannedHours.rows.map((row) => [Number(row.project_id), Number(row.planned_hours)]),
    )
    const actualByProject = new Map<number, number>(
      actualHours.rows.map((row) => [Number(row.project_id), Number(row.actual_hours)]),
    )
    const rankedRequests = requests.rows
      .map((row) => ({
        ...row,
        id: String(row.id),
        priority_score: calculatePriorityScore(row.business_value, row.urgency),
      }))
      .sort((a, b) => b.priority_score - a.priority_score)
    const snapshot = {
      report_type: input.report_type,
      period_start: input.period_start,
      period_end: input.period_end,
      projects: projects.rows.map((project) => ({
        ...project,
        planned_hours: plannedByProject.get(Number(project.id)) ?? 0,
        actual_hours: actualByProject.get(Number(project.id)) ?? 0,
      })),
      demand_ranking: rankedRequests,
      budget_changes: budgetChanges.rows,
      capacity: capacity.rows[0],
      note: 'Actuals include approved time-entry hours; monetary actual cost cannot be calculated because no employee cost-rate field exists.',
    }
    const saved = await pool.query(
      `INSERT INTO generated_reports
         (tenant_id, report_type, scope_project_id, period_start, period_end, output_format, snapshot, generated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
       RETURNING id, created_at`,
      [
        user.tenantId,
        input.report_type,
        input.scope_project_id ?? null,
        input.period_start,
        input.period_end,
        input.output_format,
        JSON.stringify(snapshot),
        user.id,
      ],
    )
    return NextResponse.json({
      success: true,
      report: { id: String(saved.rows[0].id), created_at: saved.rows[0].created_at, snapshot },
    }, { status: 201 })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Reports POST error:', error)
    return NextResponse.json({ success: false, message: 'Failed to generate report' }, { status: 500 })
  }
}
