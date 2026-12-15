import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool } from '@/lib/db'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'dashboard.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  try {
    const result = await pool.query(
      `SELECT
  id,
  type,
  message,
  related_leave_id,
  related_project_id,
  created_at,
  read_at
       FROM notifications
       WHERE tenant_id = $1 AND recipient_id = $2
       ORDER BY created_at DESC
       LIMIT 50`,
      [user.tenantId, user.id],
    )
    return NextResponse.json({ success: true, notifications: result.rows })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Notifications GET error:', error)
    return NextResponse.json({ message: 'Failed to load notifications' }, { status: 500 })
  }

  })
}
