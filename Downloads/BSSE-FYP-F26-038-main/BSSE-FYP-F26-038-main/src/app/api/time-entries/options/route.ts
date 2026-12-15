import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, isManager } from '@/lib/auth'
import { pool } from '@/lib/db'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { hasPermission } from '@/lib/permissions'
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
    const [projects, employees] = await Promise.all([
      pool.query(
        `SELECT DISTINCT p.id, p.name
         FROM projects p
         LEFT JOIN allocations a ON a.project_id = p.id AND a.tenant_id = p.tenant_id
         WHERE p.tenant_id = $1 AND ($2::boolean OR a.employee_id = $3)
           AND ($4::boolean = false OR EXISTS (
             SELECT 1 FROM project_managers pm
             WHERE pm.project_id = p.id AND pm.tenant_id = p.tenant_id AND pm.user_id = $5
           ))
         ORDER BY p.name`,
        [user.tenantId, canReviewAllTimeEntries, user.employeeId, user.role === 'Project Manager', user.id],
      ),
      canReviewAllTimeEntries
        ? user.role === 'Project Manager'
          ? pool.query(
              `SELECT DISTINCT e.id, e.name
               FROM employees e
               JOIN allocations a ON a.employee_id = e.id AND a.tenant_id = e.tenant_id
               JOIN project_managers pm ON pm.project_id = a.project_id AND pm.tenant_id = a.tenant_id
               WHERE e.tenant_id = $1 AND pm.user_id = $2
               ORDER BY e.name`,
              [user.tenantId, user.id],
            )
          : pool.query(
              `SELECT id, name FROM employees WHERE tenant_id = $1 ORDER BY name`,
              [user.tenantId],
            )
        : Promise.resolve({ rows: [{ id: user.employeeId, name: user.name }] }),
    ])
    return NextResponse.json({ success: true, projects: projects.rows, employees: employees.rows })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Time entry options GET error:', error)
    return NextResponse.json({ success: false, message: 'Failed to load time entry options' }, { status: 500 })
  }

  })
}
