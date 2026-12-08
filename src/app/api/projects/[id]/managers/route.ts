import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { canAccessProject } from '@/lib/project-access'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
type RouteContext = { params: Promise<{ id: string }> }

const assignSchema = z.object({
  user_id: z.number().int().positive(),
}).strict()

function parseId(value: string | null): number | null {
  if (value === null) return null
  const parsed = Number(value)
  return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
}

async function projectInTenant(projectId: number, tenantId: number): Promise<boolean> {
  const result = await pool.query(
    'SELECT 1 FROM projects WHERE id = $1 AND tenant_id = $2',
    [projectId, tenantId],
  )
  return (result.rowCount ?? 0) > 0
}

// GET: list Project Managers assigned to this project
export async function GET(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'projects.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    

    const projectId = parseId((await params).id)
    if (projectId === null) return NextResponse.json({ message: 'Invalid project ID' }, { status: 400 })
    if (!(await projectInTenant(projectId, user.tenantId)) || !(await canAccessProject(user, projectId))) {
      return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    }

    const result = await pool.query(
      `SELECT u.id AS user_id, u.name, u.email, pm.assigned_at
       FROM project_managers pm
       JOIN users u ON u.id = pm.user_id AND u.tenant_id = pm.tenant_id
       WHERE pm.project_id = $1 AND pm.tenant_id = $2
       ORDER BY u.name`,
      [projectId, user.tenantId],
    )
    return NextResponse.json({ success: true, managers: result.rows })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Project managers GET error:', error)
    return NextResponse.json({ message: 'Failed to load project managers' }, { status: 500 })
  }

  })
}

// POST: assign a Project Manager to this project (Admin / Portfolio Manager only)
export async function POST(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'projects.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }
  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    

    const projectId = parseId((await params).id)
    if (projectId === null) return NextResponse.json({ message: 'Invalid project ID' }, { status: 400 })

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
    }
    const validation = assignSchema.safeParse(body)
    if (!validation.success) {
      return NextResponse.json({ message: 'user_id is required' }, { status: 400 })
    }

    if (!(await projectInTenant(projectId, user.tenantId)) || !(await canAccessProject(user, projectId))) {
      return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    }

    const target = await pool.query(
      `SELECT id FROM users
       WHERE id = $1 AND tenant_id = $2 AND role = 'Project Manager' AND status = 'Active'`,
      [validation.data.user_id, user.tenantId],
    )
    if (!target.rowCount) {
      return NextResponse.json(
        { message: 'Active Project Manager not found in this workspace' },
        { status: 404 },
      )
    }

    const inserted = await pool.query(
      `INSERT INTO project_managers (project_id, user_id, tenant_id, assigned_by)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (project_id, user_id) DO NOTHING
       RETURNING project_id`,
      [projectId, validation.data.user_id, user.tenantId, user.id],
    )
    return NextResponse.json(
      { success: true, alreadyAssigned: !inserted.rowCount },
      { status: inserted.rowCount ? 201 : 200 },
    )
  } catch (error) {
    unstable_rethrow(error)
    console.error('Project managers POST error:', error)
    return NextResponse.json({ message: 'Failed to assign project manager' }, { status: 500 })
  }

  })
}

// DELETE: remove a Project Manager from this project  (?user_id=2)
export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'projects.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }
  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    

    const projectId = parseId((await params).id)
    const targetUserId = parseId(new URL(request.url).searchParams.get('user_id'))
    if (projectId === null || targetUserId === null) {
      return NextResponse.json({ message: 'Invalid project or user ID' }, { status: 400 })
    }
    if (!(await canAccessProject(user, projectId))) {
      return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    }

    const result = await pool.query(
      `DELETE FROM project_managers
       WHERE project_id = $1 AND user_id = $2 AND tenant_id = $3`,
      [projectId, targetUserId, user.tenantId],
    )
    if (!result.rowCount) {
      return NextResponse.json({ message: 'Assignment not found' }, { status: 404 })
    }
    return NextResponse.json({ success: true })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Project managers DELETE error:', error)
    return NextResponse.json({ message: 'Failed to remove project manager' }, { status: 500 })
  }

  })
}