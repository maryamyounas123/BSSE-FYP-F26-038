
import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { WORKSPACE_ROLES } from '@/lib/roles'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const schema = z.object({
  name: z.string().trim().min(2).max(60).regex(/^[\p{L}\p{N}][\p{L}\p{N} &'().-]*$/u),
  description: z.string().trim().max(240).default(''),
}).strict()

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const denied = await authorizeApiRequest(request, 'users.roles.manage')
    if (denied) return denied

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    }

    return runWithTenantDbContext(user.tenantId, async () => {
      const result = await pool.query(
        `SELECT id, name, description, created_at, updated_at
         FROM workspace_custom_roles
         WHERE tenant_id = $1 AND is_active = TRUE
         ORDER BY name`,
        [user.tenantId],
      )

      return NextResponse.json(
        { success: true, roles: result.rows },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    })
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const denied = await authorizeApiRequest(request, 'users.roles.manage')
    if (denied) return denied

    const user = await getAuthUser(request)
    if (!user || user.role !== 'Admin') {
      return NextResponse.json({ message: 'Only an Admin can create custom roles' }, { status: 403 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
    }

    const parsed = schema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Enter a valid custom role name and description', errors: parsed.error.flatten() },
        { status: 400 },
      )
    }

    const name = parsed.data.name

    if (
      name.toLowerCase() === 'admin' ||
      WORKSPACE_ROLES.some((role) => role.toLowerCase() === name.toLowerCase())
    ) {
      return NextResponse.json(
        { message: 'This name is reserved for a built-in workspace role' },
        { status: 409 },
      )
    }

    try {
      const result = await runWithTenantDbContext(user.tenantId, async () => {
        const inserted = await pool.query(
          `INSERT INTO workspace_custom_roles
           (tenant_id, name, description, created_by)
           VALUES ($1, $2, $3, $4)
           RETURNING id, name, description, created_at`,
          [user.tenantId, name, parsed.data.description, user.id],
        )

        await writeAuditEvent(pool, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'workspace.custom_role.created',
          entityType: 'workspace_custom_role',
          entityId: inserted.rows[0].id,
          metadata: { name },
        })

        return inserted
      })

      return NextResponse.json({ success: true, role: result.rows[0] }, { status: 201 })
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
        return NextResponse.json({ message: 'A role with this name already exists' }, { status: 409 })
      }

      console.error('Custom role create error:', error)
      return NextResponse.json({ message: 'Could not create custom role' }, { status: 500 })
    }
  })
}

export async function PATCH(request: NextRequest) {
  return withRequestTenant(request, async () => {
    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const denied = await authorizeApiRequest(request, 'users.roles.manage')
    if (denied) return denied

    const user = await getAuthUser(request)
    if (!user || user.role !== 'Admin') {
      return NextResponse.json({ message: 'Only an Admin can update custom roles' }, { status: 403 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
    }

    const parsed = z.object({
      id: z.number().int().positive(),
      name: schema.shape.name,
      description: schema.shape.description,
    }).strict().safeParse(body)

    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid custom role update' }, { status: 400 })
    }

    const name = parsed.data.name

    if (
      name.toLowerCase() === 'admin' ||
      WORKSPACE_ROLES.some((role) => role.toLowerCase() === name.toLowerCase())
    ) {
      return NextResponse.json({ message: 'This name is reserved' }, { status: 409 })
    }

    try {
      const result = await runWithTenantDbContext(user.tenantId, async () => {
        const client = await pool.connect()

        try {
          await client.query('BEGIN')
          await client.query('SELECT pg_advisory_xact_lock($1, $2)', [user.tenantId, 20261123])

          const current = await client.query(
            `SELECT name
             FROM workspace_custom_roles
             WHERE id = $1 AND tenant_id = $2 AND is_active = TRUE
             FOR UPDATE`,
            [parsed.data.id, user.tenantId],
          )

          if (!current.rowCount) {
            await client.query('ROLLBACK')
            return null
          }

          const previousName = current.rows[0].name

          const updated = await client.query(
            `UPDATE workspace_custom_roles
             SET name = $1, description = $2, updated_at = NOW()
             WHERE id = $3 AND tenant_id = $4
             RETURNING id, name, description`,
            [name, parsed.data.description, parsed.data.id, user.tenantId],
          )

          if (previousName !== name) {
            await client.query(
              `UPDATE users SET role = $1
               WHERE tenant_id = $2 AND role = $3`,
              [name, user.tenantId, previousName],
            )

            await client.query(
              `UPDATE workspace_role_permissions SET role = $1
               WHERE tenant_id = $2 AND role = $3`,
              [name, user.tenantId, previousName],
            )
          }

          await writeAuditEvent(client, {
            tenantId: user.tenantId,
            actorId: user.id,
            action: 'workspace.custom_role.updated',
            entityType: 'workspace_custom_role',
            entityId: parsed.data.id,
            metadata: { before: previousName, after: name },
          })

          await client.query('COMMIT')
          return updated.rows[0]
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined)
          throw error
        } finally {
          client.release()
        }
      })

      if (!result) {
        return NextResponse.json({ message: 'Custom role not found' }, { status: 404 })
      }

      return NextResponse.json({ success: true, role: result })
    } catch (error) {
      if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
        return NextResponse.json({ message: 'A role with this name already exists' }, { status: 409 })
      }

      console.error('Custom role update error:', error)
      return NextResponse.json({ message: 'Could not update custom role' }, { status: 500 })
    }
  })
}

export async function DELETE(request: NextRequest) {
  return withRequestTenant(request, async () => {
    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const denied = await authorizeApiRequest(request, 'users.roles.manage')
    if (denied) return denied

    const user = await getAuthUser(request)
    if (!user || user.role !== 'Admin') {
      return NextResponse.json({ message: 'Only an Admin can archive custom roles' }, { status: 403 })
    }

    const id = Number(new URL(request.url).searchParams.get('id'))
    if (!Number.isSafeInteger(id) || id <= 0) {
      return NextResponse.json({ message: 'Invalid role ID' }, { status: 400 })
    }

    return runWithTenantDbContext(user.tenantId, async () => {
      const client = await pool.connect()

      try {
        await client.query('BEGIN')
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [user.tenantId, 20261123])

        const roleResult = await client.query(
          `SELECT id, name
           FROM workspace_custom_roles
           WHERE id = $1
             AND tenant_id = $2
             AND is_active = TRUE
           FOR UPDATE`,
          [id, user.tenantId],
        )

        if (!roleResult.rowCount) {
          await client.query('ROLLBACK')
          return NextResponse.json({ message: 'Custom role not found' }, { status: 404 })
        }

        const roleName = roleResult.rows[0].name

        const assigned = await client.query(
          `SELECT 1
           FROM users
           WHERE tenant_id = $1 AND role = $2
           LIMIT 1`,
          [user.tenantId, roleName],
        )

        if (assigned.rowCount) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'This role is assigned to users. Reassign those users before archiving it.' },
            { status: 409 },
          )
        }

        await client.query(
          `UPDATE workspace_custom_roles
           SET is_active = FALSE, updated_at = NOW()
           WHERE id = $1 AND tenant_id = $2`,
          [id, user.tenantId],
        )

        await client.query(
          `DELETE FROM workspace_role_permissions
           WHERE tenant_id = $1 AND role = $2`,
          [user.tenantId, roleName],
        )

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'workspace.custom_role.archived',
          entityType: 'workspace_custom_role',
          entityId: id,
          metadata: { name: roleName },
        })

        await client.query('COMMIT')
        return NextResponse.json({ success: true })
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        console.error('Custom role archive error:', error)
        return NextResponse.json({ message: 'Could not archive custom role' }, { status: 500 })
      } finally {
        client.release()
      }
    })
  })
}
