import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { canAccessProject } from '@/lib/project-access'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
type RouteContext = { params: Promise<{ id: string }> }

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'scenarios.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  
  const id = (await params).id
  if (!/^[1-9]\d{0,17}$/.test(id)) return NextResponse.json({ message: 'Invalid scenario ID' }, { status: 400 })
  try {
    const existing = await pool.query(
      `SELECT project_id FROM what_if_scenarios WHERE id = $1 AND tenant_id = $2`,
      [id, user.tenantId],
    )
    if (!existing.rowCount) return NextResponse.json({ message: 'Scenario not found' }, { status: 404 })
    if (!(await canAccessProject(user, Number(existing.rows[0].project_id)))) {
      return NextResponse.json({ message: 'Scenario not found' }, { status: 404 })
    }
    const result = await pool.query(
      `DELETE FROM what_if_scenarios WHERE id = $1 AND tenant_id = $2 RETURNING id`,
      [id, user.tenantId],
    )
    if (!result.rowCount) return NextResponse.json({ message: 'Scenario not found' }, { status: 404 })
    return NextResponse.json({ success: true })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Scenario DELETE error:', error)
    return NextResponse.json({ success: false, message: 'Failed to delete scenario' }, { status: 500 })
  }

  })
}
