import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { canAccessProject } from '@/lib/project-access'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
type RouteContext = { params: Promise<{ id: string }> }
const decisionSchema = z.object({ status: z.enum(['approved', 'rejected']) })

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'budget.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  
  const rawId = (await params).id
  if (!/^[1-9]\d{0,17}$/.test(rawId)) return NextResponse.json({ message: 'Invalid request ID' }, { status: 400 })
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = decisionSchema.safeParse(body)
  if (!validation.success) return NextResponse.json({ message: 'Invalid decision' }, { status: 400 })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const current = await client.query(
      `SELECT id, project_id, requested_amount, status
       FROM budget_change_requests
       WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [rawId, user.tenantId],
    )
    if (!current.rowCount) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Budget change request not found' }, { status: 404 })
    }
    if (!(await canAccessProject(user, Number(current.rows[0].project_id)))) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Budget change request not found' }, { status: 404 })
    }
    if (current.rows[0].status !== 'pending') {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Budget change request already decided' }, { status: 409 })
    }
    if (validation.data.status === 'approved') {
      await client.query(
        `UPDATE projects
         SET budget = COALESCE(budget, 0) + $1
         WHERE id = $2 AND tenant_id = $3`,
        [current.rows[0].requested_amount, current.rows[0].project_id, user.tenantId],
      )
    }
    const updated = await client.query(
      `UPDATE budget_change_requests
       SET status = $1, decided_by = $2, decided_at = NOW()
       WHERE id = $3 AND tenant_id = $4
       RETURNING id, project_id, status, decided_at`,
      [validation.data.status, user.id, rawId, user.tenantId],
    )
    await writeAuditEvent(client, { tenantId: user.tenantId, actorId: user.id, action: `budget_change.${validation.data.status}`, entityType: 'budget_change_request', entityId: rawId, metadata: { project_id: current.rows[0].project_id, requested_amount: current.rows[0].requested_amount } })
    await client.query('COMMIT')
    return NextResponse.json({ success: true, request: { ...updated.rows[0], id: String(updated.rows[0].id) } })
  } catch (error) {
    unstable_rethrow(error)
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Budget decision rollback error:', rollbackError)
    })
    console.error('Budget change request PATCH error:', error)
    return NextResponse.json({ success: false, message: 'Failed to decide budget change request' }, { status: 500 })
  } finally {
    client.release()
  }

  })
}
