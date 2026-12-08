import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
type RouteContext = { params: Promise<{ id: string }> }
const decisionSchema = z.object({ status: z.enum(['approved', 'rejected']) })

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'time_entries.approve');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  
  const id = (await params).id
  if (!/^[1-9]\d{0,17}$/.test(id)) return NextResponse.json({ message: 'Invalid time entry ID' }, { status: 400 })
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = decisionSchema.safeParse(body)
  if (!validation.success) return NextResponse.json({ message: 'Invalid decision' }, { status: 400 })
  try {
    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query(
      `UPDATE weekly_time_entries
       SET status = $1, decided_by = $2, decided_at = NOW(), updated_at = NOW()
       WHERE id = $3 AND tenant_id = $4 AND status = 'submitted'
         AND ($5::boolean = false OR EXISTS (
           SELECT 1 FROM project_managers pm
           WHERE pm.project_id = weekly_time_entries.project_id
             AND pm.tenant_id = weekly_time_entries.tenant_id
             AND pm.user_id = $6
         ))
       RETURNING id, status, decided_at`,
        [validation.data.status, user.id, id, user.tenantId, user.role === 'Project Manager', user.id],
      )
      if (!result.rowCount) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Submitted time entry not found' }, { status: 404 })
      }
      await writeAuditEvent(client, {
        tenantId: user.tenantId, actorId: user.id,
        action: `time_entry.${validation.data.status}`,
        entityType: 'weekly_time_entry', entityId: id,
        metadata: { status: validation.data.status },
      })
      await client.query('COMMIT')
      return NextResponse.json({ success: true, entry: { ...result.rows[0], id: String(result.rows[0].id) } })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Time entry PATCH error:', error)
    return NextResponse.json({ success: false, message: 'Failed to decide time entry' }, { status: 500 })
  }

  })
}
