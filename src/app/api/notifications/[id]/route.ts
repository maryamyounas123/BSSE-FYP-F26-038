import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const readSchema = z.object({ read: z.literal(true) }).strict()

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'dashboard.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  const id = Number((await params).id)
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ message: 'Invalid notification ID' }, { status: 400 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = readSchema.safeParse(body)
  if (!validation.success) return NextResponse.json({ message: 'Invalid notification update' }, { status: 400 })

  try {
    const result = await pool.query(
      `UPDATE notifications
       SET read_at = COALESCE(read_at, NOW())
       WHERE id = $1 AND tenant_id = $2 AND recipient_id = $3
       RETURNING id, type, message, related_leave_id, created_at, read_at`,
      [id, user.tenantId, user.id],
    )
    if (result.rowCount === 0) return NextResponse.json({ message: 'Notification not found' }, { status: 404 })
    return NextResponse.json({ success: true, notification: result.rows[0] })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Notifications PATCH error:', error)
    return NextResponse.json({ message: 'Failed to update notification' }, { status: 500 })
  }

  })
}
