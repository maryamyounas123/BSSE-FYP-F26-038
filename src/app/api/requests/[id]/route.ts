import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, isManager } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { calculatePriorityScore } from '@/lib/demand-priority'
import { pool } from '@/lib/db'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
type RouteContext = { params: Promise<{ id: string }> }
const actionSchema = z.object({
  action: z.enum(['approve', 'reject', 'comment']),
  comment: z.string().trim().max(2000).optional(),
})

function requestId(raw: string): string | null {
  return /^[1-9]\d{0,17}$/.test(raw) ? raw : null
}

export async function GET(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'requests.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    const id = requestId((await params).id)
    if (!id) return NextResponse.json({ message: 'Invalid request ID' }, { status: 400 })
    const canViewAllRequests = isManager(user.role) || await hasPermission(user, 'requests.review')
    const result = await pool.query(
      `SELECT r.id, r.title, r.outcome, r.business_value, r.urgency, r.skills,
              TO_CHAR(r.target_start, 'YYYY-MM-DD') AS target_start,
              TO_CHAR(r.target_end, 'YYYY-MM-DD') AS target_end,
              r.budget_cap, r.status, r.submitted_by, u.name AS requested_by,
              r.created_at, r.updated_at
       FROM demand_requests r
       JOIN users u ON u.id = r.submitted_by AND u.tenant_id = r.tenant_id
       WHERE r.id = $1 AND r.tenant_id = $2
         AND ($3::boolean OR r.submitted_by = $4)`,
      [id, user.tenantId, canViewAllRequests, user.id],
    )
    if (!result.rowCount) return NextResponse.json({ message: 'Request not found' }, { status: 404 })
    const history = await pool.query(
      `SELECT h.id, h.action, h.comment, h.created_at, u.name AS actor_name
       FROM demand_request_history h
       JOIN users u ON u.id = h.actor_id AND u.tenant_id = h.tenant_id
       WHERE h.tenant_id = $1 AND h.request_id = $2
       ORDER BY h.created_at, h.id`,
      [user.tenantId, id],
    )
    const row = result.rows[0]
    return NextResponse.json({
      success: true,
      request: {
        ...row,
        id: String(row.id),
        priority_score: calculatePriorityScore(row.business_value, row.urgency),
        history: history.rows.map((item) => ({ ...item, id: String(item.id) })),
      },
    })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Request GET error:', error)
    return NextResponse.json({ success: false, message: 'Failed to load request' }, { status: 500 })
  }

  })
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'requests.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  const id = requestId((await params).id)
  if (!id) return NextResponse.json({ message: 'Invalid request ID' }, { status: 400 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ success: false, message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = actionSchema.safeParse(body)
  if (!validation.success) return NextResponse.json({ success: false, message: 'Invalid action' }, { status: 400 })
  const { action, comment } = validation.data
  if (action !== 'comment' && !(await hasPermission(user, 'requests.approve'))) {
    return NextResponse.json({ message: 'Manager access required' }, { status: 403 })
  }
  if (action === 'comment' && !comment) {
    return NextResponse.json({ message: 'A comment is required' }, { status: 400 })
  }

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const current = await client.query(
      `SELECT id, submitted_by, status FROM demand_requests
       WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
      [id, user.tenantId],
    )
    if (!current.rowCount) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Request not found' }, { status: 404 })
    }
    const row = current.rows[0]
    if (action === 'comment' && !(await hasPermission(user, 'requests.review')) && Number(row.submitted_by) !== user.id) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Request not found' }, { status: 404 })
    }
    if (action !== 'comment' && !['business_review', 'portfolio_review'].includes(row.status)) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Request is no longer awaiting a decision' }, { status: 409 })
    }
    if (action !== 'comment' && row.status === 'portfolio_review' &&
        !(await hasPermission(user, 'requests.review'))) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Portfolio Manager access required for the final decision' }, { status: 403 })
    }

    let status = row.status
    let historyAction: 'approved' | 'rejected' | 'commented'
    if (action === 'approve') {
      status = row.status === 'business_review' ? 'portfolio_review' : 'approved'
      historyAction = 'approved'
      await client.query(
        `UPDATE demand_requests SET status = $1, updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3`,
        [status, id, user.tenantId],
      )
    } else if (action === 'reject') {
      status = 'rejected'
      historyAction = 'rejected'
      await client.query(
        `UPDATE demand_requests SET status = $1, updated_at = NOW()
         WHERE id = $2 AND tenant_id = $3`,
        [status, id, user.tenantId],
      )
    } else {
      historyAction = 'commented'
    }
    await client.query(
      `INSERT INTO demand_request_history (tenant_id, request_id, actor_id, action, comment)
       VALUES ($1, $2, $3, $4, $5)`,
      [user.tenantId, id, user.id, historyAction, comment ?? null],
    )
    await client.query('COMMIT')
    return NextResponse.json({ success: true, status })
  } catch (error) {
    unstable_rethrow(error)
    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error('Request update rollback error:', rollbackError)
    })
    console.error('Request PATCH error:', error)
    return NextResponse.json({ success: false, message: 'Failed to update request' }, { status: 500 })
  } finally {
    client.release()
  }

  })
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'requests.review');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  
  const id = requestId((await params).id)
  if (!id) return NextResponse.json({ message: 'Invalid request ID' }, { status: 400 })
  try {
    const result = await pool.query(
      `DELETE FROM demand_requests
       WHERE id = $1 AND tenant_id = $2 AND status = 'business_review'
       RETURNING id`,
      [id, user.tenantId],
    )
    if (!result.rowCount) return NextResponse.json({ message: 'Pending request not found' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Request DELETE error:', error)
    return NextResponse.json({ success: false, message: 'Failed to delete request' }, { status: 500 })
  }

  })
}
