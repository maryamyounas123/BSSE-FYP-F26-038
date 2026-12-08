import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { canAccessProject } from '@/lib/project-access'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const projectSchema = z.object({
  name: z.string().trim().min(2).max(150),
  start_date: z.string().date().nullable().optional(),
  end_date: z.string().date().nullable().optional(),
  budget: z.number().nonnegative().nullable().optional(),
  status: z.enum(['planning', 'active', 'completed', 'on-hold']),
  manager_ids: z.array(z.number().int().positive()).optional(),
}).refine(
  (data) =>
    !data.start_date ||
    !data.end_date ||
    data.end_date >= data.start_date,
  {
    message: 'End date cannot be before start date',
    path: ['end_date'],
  }
)

type RouteContext = {
  params: Promise<{ id: string }>
}

export async function PUT(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
  const apiAuthorizationError = await authorizeApiRequest(request, 'projects.manage')
  if (apiAuthorizationError) return apiAuthorizationError

  if (!hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

    const { id } = await params
    const projectId = Number(id)

    if (!Number.isSafeInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ success: false, message: 'Invalid project ID' }, { status: 400 })
    }
    if (!(await canAccessProject(user, projectId))) {
      return NextResponse.json({ success: false, message: 'Project not found' }, { status: 404 })
    }

    const body = await request.json()
    const validation = projectSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        { success: false, message: 'Invalid project data', errors: validation.error.flatten() },
        { status: 400 }
      )
    }

    const { name, start_date, end_date, budget, status, manager_ids } = validation.data

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(user.tenantId)])

      const result = await client.query(
        `
        UPDATE projects
        SET name = $1, start_date = $2, end_date = $3, budget = $4, status = $5
        WHERE id = $6 AND tenant_id = $7
        RETURNING id, tenant_id, name, start_date, end_date, budget, status, created_at
        `,
        [name, start_date ?? null, end_date ?? null, budget ?? null, status, projectId, user.tenantId]
      )

      if (result.rowCount === 0) {
        await client.query('ROLLBACK')
        return NextResponse.json({ success: false, message: 'Project not found' }, { status: 404 })
      }

      if (manager_ids !== undefined) {
        const uniqueManagerIds = [...new Set(manager_ids)]
        await client.query(
          `DELETE FROM project_managers WHERE tenant_id = $1 AND project_id = $2`,
          [user.tenantId, projectId]
        )
        if (uniqueManagerIds.length > 0) {
          await client.query(
            `INSERT INTO project_managers (tenant_id, project_id, user_id)
             SELECT $1, $2, u.id
             FROM users u
             WHERE u.tenant_id = $1 AND u.id = ANY($3::int[])
             ON CONFLICT DO NOTHING`,
            [user.tenantId, projectId, uniqueManagerIds]
          )
        }
      }

      await writeAuditEvent(client, {
        tenantId: user.tenantId,
        actorId: user.id,
        action: 'project.updated',
        entityType: 'project',
        entityId: projectId,
        metadata: { name, status, manager_ids },
      })
      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        message: 'Project updated successfully',
        project: result.rows[0],
      })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Project PUT error:', error)
    return NextResponse.json({ success: false, message: 'Failed to update project' }, { status: 500 })
  }

  })
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
  const apiAuthorizationError = await authorizeApiRequest(request, 'projects.manage')
  if (apiAuthorizationError) return apiAuthorizationError

  if (!hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

    const { id } = await params
    const projectId = Number(id)

    if (!Number.isSafeInteger(projectId) || projectId <= 0) {
      return NextResponse.json({ success: false, message: 'Invalid project ID' }, { status: 400 })
    }
    if (!(await canAccessProject(user, projectId))) {
      return NextResponse.json({ success: false, message: 'Project not found' }, { status: 404 })
    }

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      const result = await client.query(
        `DELETE FROM projects WHERE id = $1 AND tenant_id = $2 RETURNING id, tenant_id, name`,
        [projectId, user.tenantId]
      )

      if (result.rowCount === 0) {
        await client.query('ROLLBACK')
        return NextResponse.json({ success: false, message: 'Project not found' }, { status: 404 })
      }
      const project = result.rows[0]
      await writeAuditEvent(client, {
        tenantId: user.tenantId,
        actorId: user.id,
        action: 'project.deleted',
        entityType: 'project',
        entityId: projectId,
        metadata: { name: project.name },
      })
      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        message: 'Project deleted successfully',
        project,
      })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Project DELETE error:', error)
    return NextResponse.json(
      { success: false, message: 'Failed to delete project. It may have related allocations or requirements.' },
      { status: 500 }
    )
  }

  })
}