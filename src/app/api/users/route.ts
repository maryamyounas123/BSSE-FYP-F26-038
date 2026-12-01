import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool } from '@/lib/db'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
export async function GET(request: NextRequest) {
    const apiAuthorizationError = await authorizeApiRequest(request, 'users.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    

    const result = await pool.query(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.employee_id, e.name AS employee_name
       FROM users u
       LEFT JOIN employees e
         ON e.id = u.employee_id
        AND e.tenant_id = u.tenant_id
       WHERE u.tenant_id = $1
       ORDER BY u.name`,
      [user.tenantId],
    )
    return NextResponse.json({ success: true, users: result.rows })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Users GET error:', error)
    return NextResponse.json({ message: 'Failed to load user accounts' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  const authorizationError = await authorizeApiRequest(request, 'users.manage')
  if (authorizationError) return authorizationError
  return NextResponse.json(
    { message: 'Direct account creation is disabled. Send an invitation so the user can set their own password.' },
    { status: 410 },
  )
}
