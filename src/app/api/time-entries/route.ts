import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, isManager } from '@/lib/auth'
import { pool } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import type { PoolClient } from 'pg'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { hasPermission } from '@/lib/permissions'
const entrySchema = z.object({
  project_id: z.number().int().positive(),
  employee_id: z.number().int().positive().optional(),
  week_start: z.string().date(),
  hours: z.number().positive().max(168),
  notes: z.string().trim().max(2000).default(''),
})

function isMonday(value: string) {
  return new Date(`${value}T00:00:00.000Z`).getUTCDay() === 1
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'time_entries.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    const canReviewAllTimeEntries = isManager(user.role) || await hasPermission(user, 'time_entries.approve')
    if (!canReviewAllTimeEntries && user.employeeId === null) {
      return NextResponse.json({ message: 'Employee profile is not linked to this account' }, { status: 403 })
    }
    const { searchParams } = new URL(request.url)
    const weekStart = searchParams.get('week_start')
    if (weekStart && (!z.string().date().safeParse(weekStart).success || !isMonday(weekStart))) {
      return NextResponse.json({ message: 'week_start must be a Monday date' }, { status: 400 })
    }
    const result = await pool.query(
      `SELECT t.id, t.employee_id, e.name AS employee_name, t.project_id, p.name AS project_name,
              TO_CHAR(t.week_start, 'YYYY-MM-DD') AS week_start, t.hours, t.notes, t.status,
              t.entered_by, t.decided_by, t.created_at, t.updated_at
       FROM weekly_time_entries t
       JOIN employees e ON e.id = t.employee_id AND e.tenant_id = t.tenant_id
       JOIN projects p ON p.id = t.project_id AND p.tenant_id = t.tenant_id
       WHERE t.tenant_id = $1
         AND ($2::boolean OR t.employee_id = $3)
         AND ($4::date IS NULL OR t.week_start = $4::date)
         AND ($5::boolean = false OR EXISTS (
           SELECT 1 FROM project_managers pm
           WHERE pm.project_id = t.project_id AND pm.tenant_id = t.tenant_id AND pm.user_id = $6
         ))
       ORDER BY t.week_start DESC, e.name, p.name`,
      [user.tenantId, canReviewAllTimeEntries, user.employeeId, weekStart, user.role === 'Project Manager', user.id],
    )
    return NextResponse.json({ success: true, entries: result.rows.map((row) => ({ ...row, id: String(row.id) })) })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Time entries GET error:', error)
    return NextResponse.json({ success: false, message: 'Failed to load weekly hours' }, { status: 500 })
  }

  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'time_entries.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  if (!isManager(user.role) && user.employeeId === null) {
    return NextResponse.json({ message: 'Employee profile is not linked to this account' }, { status: 403 })
  }
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = entrySchema.safeParse(body)
  if (!validation.success) return NextResponse.json({ message: 'Invalid weekly hours entry', errors: validation.error.flatten() }, { status: 400 })
  const value = validation.data
  if (!isMonday(value.week_start)) return NextResponse.json({ message: 'week_start must be a Monday' }, { status: 400 })
  const futureWeek = await pool.query(
    `SELECT $1::date > date_trunc('week', CURRENT_DATE)::date AS is_future`,
    [value.week_start],
  )
  if (futureWeek.rows[0].is_future) {
    return NextResponse.json({ message: 'Weekly hours cannot be entered for a future week' }, { status: 400 })
  }
  if (user.role === 'Project Manager') {
    const assigned = await pool.query(
      `SELECT 1 FROM project_managers WHERE tenant_id = $1 AND project_id = $2 AND user_id = $3`,
      [user.tenantId, value.project_id, user.id],
    )
    if (!assigned.rowCount) return NextResponse.json({ message: 'Project not found' }, { status: 404 })
  }

  const employeeId = isManager(user.role) ? value.employee_id : user.employeeId
  if (!employeeId) return NextResponse.json({ message: 'Employee ID is required' }, { status: 400 })
  if (!isManager(user.role) && value.employee_id !== undefined && value.employee_id !== employeeId) {
    return NextResponse.json({ message: 'You may only submit your own weekly hours' }, { status: 403 })
  }

  try {
    const client: PoolClient = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query(
      `INSERT INTO weekly_time_entries
         (tenant_id, employee_id, project_id, week_start, hours, notes, entered_by)
       SELECT $1, e.id, p.id, $4, $5, $6, $7
       FROM employees e
       JOIN projects p ON p.tenant_id = e.tenant_id
       WHERE e.id = $2 AND p.id = $3 AND e.tenant_id = $1
         AND ($8::boolean = true OR EXISTS (
           SELECT 1 FROM allocations a
           WHERE a.tenant_id = $1 AND a.employee_id = e.id
             AND a.project_id = p.id AND a.week_start = $4::date
         ))
       ON CONFLICT (tenant_id, employee_id, project_id, week_start)
       DO UPDATE SET hours = EXCLUDED.hours, notes = EXCLUDED.notes, status = 'submitted',
                     decided_by = NULL, decided_at = NULL, updated_at = NOW()
       WHERE weekly_time_entries.status <> 'approved'
       RETURNING id, employee_id, project_id, TO_CHAR(week_start, 'YYYY-MM-DD') AS week_start,
                 hours, notes, status, updated_at`,
        [user.tenantId, employeeId, value.project_id, value.week_start, value.hours, value.notes, user.id, isManager(user.role)],
      )
      if (!result.rowCount) {
        const exists = await client.query(
        `SELECT 1 FROM employees e JOIN projects p ON p.tenant_id = e.tenant_id
         WHERE e.id = $1 AND p.id = $2 AND e.tenant_id = $3
           AND ($4::boolean = true OR EXISTS (
             SELECT 1 FROM allocations a
             WHERE a.tenant_id = $3 AND a.employee_id = e.id
               AND a.project_id = p.id AND a.week_start = $5::date
           ))`,
          [employeeId, value.project_id, user.tenantId, isManager(user.role), value.week_start],
        )
        await client.query('ROLLBACK')
        if (!exists.rowCount) return NextResponse.json({ message: 'Employee or project not found' }, { status: 404 })
        return NextResponse.json({ message: 'Approved weekly hours cannot be changed' }, { status: 409 })
      }
      await writeAuditEvent(client, {
        tenantId: user.tenantId, actorId: user.id, action: 'time_entry.submitted',
        entityType: 'weekly_time_entry', entityId: result.rows[0].id,
        metadata: { employee_id: employeeId, project_id: value.project_id, week_start: value.week_start, hours: value.hours },
      })
      await client.query('COMMIT')
      return NextResponse.json({ success: true, entry: { ...result.rows[0], id: String(result.rows[0].id) } }, { status: 201 })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Time entries POST error:', error)
    return NextResponse.json({ success: false, message: 'Failed to save weekly hours' }, { status: 500 })
  }

  })
}
