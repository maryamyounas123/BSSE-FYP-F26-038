import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { canAccessProject, getAssignedProjectIds } from '@/lib/project-access'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const scenarioSchema = z.object({
  title: z.string().trim().min(2).max(180),
  project_id: z.number().int().positive(),
  week_start: z.string().date(),
  additional_weekly_hours: z.number().min(-168).max(168),
  headcount_change: z.number().int().min(-20).max(20),
})

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'scenarios.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    
    const assignedProjectIds = await getAssignedProjectIds(user)
    const result = await pool.query(
      `SELECT s.id, s.project_id, p.name AS project_name, s.title, s.inputs, s.results,
              s.created_by, u.name AS created_by_name, s.created_at
       FROM what_if_scenarios s
       LEFT JOIN projects p ON p.id = s.project_id AND p.tenant_id = s.tenant_id
       JOIN users u ON u.id = s.created_by AND u.tenant_id = s.tenant_id
       WHERE s.tenant_id = $1
         AND ($2::integer[] IS NULL OR s.project_id = ANY($2::integer[]))
       ORDER BY s.created_at DESC LIMIT 100`,
      [user.tenantId, assignedProjectIds],
    )
    return NextResponse.json({ success: true, scenarios: result.rows.map((row) => ({ ...row, id: String(row.id) })) })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Scenarios GET error:', error)
    return NextResponse.json({ success: false, message: 'Failed to load scenarios' }, { status: 500 })
  }

  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'scenarios.manage');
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
  const validation = scenarioSchema.safeParse(body)
  if (!validation.success) return NextResponse.json({ message: 'Invalid scenario', errors: validation.error.flatten() }, { status: 400 })
  const value = validation.data
  if (!(await canAccessProject(user, value.project_id))) {
    return NextResponse.json({ message: 'Project not found' }, { status: 404 })
  }
  if (new Date(`${value.week_start}T00:00:00.000Z`).getUTCDay() !== 1) {
    return NextResponse.json({ message: 'week_start must be a Monday' }, { status: 400 })
  }
  try {
    const project = await pool.query(
      `SELECT id, name FROM projects WHERE tenant_id = $1 AND id = $2`,
      [user.tenantId, value.project_id],
    )
    if (!project.rowCount) return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    const [portfolio, projectLoad] = await Promise.all([
      pool.query(
        `SELECT COUNT(e.id)::int AS employee_count,
                COALESCE(SUM(GREATEST(e.weekly_capacity - COALESCE(deductions.hours, 0), 0)), 0) AS capacity,
                COALESCE(SUM(booked.hours), 0) AS booked
         FROM employees e
         LEFT JOIN LATERAL (
           SELECT SUM(a.allocation_hours) AS hours FROM allocations a
           WHERE a.tenant_id = e.tenant_id AND a.employee_id = e.id AND a.week_start = $2
         ) booked ON TRUE
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(
             GREATEST(
               COALESCE((
                 SELECT MAX(l.hours_per_day)
                 FROM leaves l
                 WHERE l.tenant_id = e.tenant_id
                   AND l.employee_id = e.id
                   AND l.status = 'approved'
                   AND dates.day::date BETWEEN l.start_date AND l.end_date
               ), 0),
               COALESCE((
                 SELECT MAX(h.hours_per_day)
                 FROM holidays h
                 WHERE h.tenant_id = e.tenant_id
                   AND h.holiday_date = dates.day::date
               ), 0)
             )
           ), 0) AS hours
           FROM generate_series($2::date, $2::date + 4, interval '1 day') dates(day)
           WHERE EXTRACT(ISODOW FROM dates.day) BETWEEN 1 AND 5
         ) deductions ON TRUE
         WHERE e.tenant_id = $1`,
        [user.tenantId, value.week_start],
      ),
      pool.query(
        `SELECT COALESCE(SUM(allocation_hours), 0) AS hours
         FROM allocations
         WHERE tenant_id = $1 AND project_id = $2 AND week_start = $3`,
        [user.tenantId, value.project_id, value.week_start],
      ),
    ])
    const baseCapacity = Number(portfolio.rows[0].capacity)
    const bookedHours = Number(portfolio.rows[0].booked)
    const employeeCount = Number(portfolio.rows[0].employee_count)
    if (value.headcount_change < -employeeCount) {
      return NextResponse.json({ message: 'Headcount reduction cannot exceed the current employee count' }, { status: 400 })
    }
    if (value.headcount_change !== 0 && employeeCount === 0) {
      return NextResponse.json({ message: 'Headcount capacity cannot be estimated without current employees' }, { status: 400 })
    }
    const avgCapacity = employeeCount ? baseCapacity / employeeCount : 0
    const projectedCapacity = Math.max(0, baseCapacity + value.headcount_change * avgCapacity)
    const baseProjectHours = Number(projectLoad.rows[0].hours)
    if (value.additional_weekly_hours < -baseProjectHours) {
      return NextResponse.json({ message: 'Hours reduction cannot exceed the project’s current weekly bookings' }, { status: 400 })
    }
    const projectedBooked = Math.max(0, bookedHours + value.additional_weekly_hours)
    const projectedProjectHours = Math.max(0, baseProjectHours + value.additional_weekly_hours)
    const results = {
      project_name: project.rows[0].name,
      week_start: value.week_start,
      current_capacity_hours: baseCapacity,
      projected_capacity_hours: projectedCapacity,
      average_effective_capacity_per_person: employeeCount ? Number(avgCapacity.toFixed(1)) : 0,
      current_booked_hours: bookedHours,
      projected_booked_hours: projectedBooked,
      current_project_hours: baseProjectHours,
      projected_project_hours: projectedProjectHours,
      current_utilization: baseCapacity > 0 ? Number((bookedHours / baseCapacity * 100).toFixed(1)) : 0,
      projected_utilization: projectedCapacity > 0 ? Number((projectedBooked / projectedCapacity * 100).toFixed(1)) : 0,
    }
    const inputs = {
      week_start: value.week_start,
      additional_weekly_hours: value.additional_weekly_hours,
      headcount_change: value.headcount_change,
    }
    const saved = await pool.query(
      `INSERT INTO what_if_scenarios (tenant_id, project_id, created_by, title, inputs, results)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)
       RETURNING id, created_at`,
      [user.tenantId, value.project_id, user.id, value.title, JSON.stringify(inputs), JSON.stringify(results)],
    )
    return NextResponse.json({ success: true, scenario: { id: String(saved.rows[0].id), title: value.title, inputs, results, created_at: saved.rows[0].created_at } }, { status: 201 })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Scenarios POST error:', error)
    return NextResponse.json({ success: false, message: 'Failed to calculate and save scenario' }, { status: 500 })
  }

  })
}
