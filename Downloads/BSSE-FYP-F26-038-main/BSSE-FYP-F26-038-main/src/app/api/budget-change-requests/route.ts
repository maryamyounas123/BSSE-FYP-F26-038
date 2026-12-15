import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { canAccessProject, getAssignedProjectIds } from '@/lib/project-access'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const budgetChangeSchema = z.object({
  project_id: z.number().int().positive(),
  title: z.string().trim().min(2).max(180),
  requested_amount: z.number().positive().max(999999999999),
  reason: z.string().trim().max(5000).default(''),
})

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'budget.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    
    const rawProjectId = new URL(request.url).searchParams.get('project_id')
    const projectId = rawProjectId === null ? null : Number(rawProjectId)
    if (rawProjectId !== null && (!Number.isSafeInteger(projectId) || Number(projectId) <= 0)) {
      return NextResponse.json({ message: 'Invalid project ID' }, { status: 400 })
    }
    const assignedProjectIds = await getAssignedProjectIds(user)
    if (projectId !== null && !(await canAccessProject(user, projectId))) return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    const result = await pool.query(
      `SELECT b.id, b.project_id, p.name AS project_name, b.title,
              b.requested_amount, b.reason, b.status, b.created_at,
              b.requested_by, requester.name AS requester_name,
              b.decided_by, decider.name AS decider_name, b.decided_at
       FROM budget_change_requests b
       JOIN projects p ON p.id = b.project_id AND p.tenant_id = b.tenant_id
       JOIN users requester ON requester.id = b.requested_by AND requester.tenant_id = b.tenant_id
       LEFT JOIN users decider ON decider.id = b.decided_by AND decider.tenant_id = b.tenant_id
       WHERE b.tenant_id = $1 AND ($2::integer IS NULL OR b.project_id = $2)
         AND ($3::integer[] IS NULL OR b.project_id = ANY($3::integer[]))
       ORDER BY b.created_at DESC`,
      [user.tenantId, projectId, assignedProjectIds],
    )
    return NextResponse.json({ success: true, requests: result.rows.map((row) => ({ ...row, id: String(row.id) })) })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Budget change requests GET error:', error)
    return NextResponse.json({ success: false, message: 'Failed to load budget change requests' }, { status: 500 })
  }

  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'budget.manage');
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
  const validation = budgetChangeSchema.safeParse(body)
  if (!validation.success) return NextResponse.json({ message: 'Invalid budget change request', errors: validation.error.flatten() }, { status: 400 })
  try {
    const { project_id, title, requested_amount, reason } = validation.data
    if (!(await canAccessProject(user, project_id))) return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    const result = await pool.query(
      `INSERT INTO budget_change_requests
         (tenant_id, project_id, title, requested_amount, reason, requested_by)
       SELECT $1, p.id, $3, $4, $5, $6
       FROM projects p
       WHERE p.id = $2 AND p.tenant_id = $1
       RETURNING id, status, created_at`,
      [user.tenantId, project_id, title, requested_amount, reason, user.id],
    )
    if (!result.rowCount) return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    return NextResponse.json({ success: true, request: { ...result.rows[0], id: String(result.rows[0].id) } }, { status: 201 })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Budget change requests POST error:', error)
    return NextResponse.json({ success: false, message: 'Failed to submit budget change request' }, { status: 500 })
  }

  })
}
