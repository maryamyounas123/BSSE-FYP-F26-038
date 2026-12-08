import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool } from '@/lib/db'
import { getAssignedProjectIds } from '@/lib/project-access'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
type RouteContext = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'reports.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    
    const id = (await params).id
    if (!/^[1-9]\d{0,17}$/.test(id)) return NextResponse.json({ message: 'Invalid report ID' }, { status: 400 })
    const assignedProjectIds = await getAssignedProjectIds(user)
    const result = await pool.query(
      `SELECT id, report_type, TO_CHAR(period_start, 'YYYY-MM-DD') AS period_start,
              TO_CHAR(period_end, 'YYYY-MM-DD') AS period_end, output_format, snapshot, created_at
       FROM generated_reports r
       WHERE r.id = $1 AND r.tenant_id = $2
         AND ($3::integer[] IS NULL OR r.scope_project_id = ANY($3::integer[]) OR (r.scope_project_id IS NULL AND r.generated_by = $4))`,
      [id, user.tenantId, assignedProjectIds, user.id],
    )
    if (!result.rowCount) return NextResponse.json({ message: 'Report not found' }, { status: 404 })
    return NextResponse.json({
      success: true,
      report: { ...result.rows[0], id: String(result.rows[0].id) },
    })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Report GET error:', error)
    return NextResponse.json({ success: false, message: 'Failed to load report' }, { status: 500 })
  }

  })
}
