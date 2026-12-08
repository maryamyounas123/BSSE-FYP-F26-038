
import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { PERMISSION_CATALOG } from '@/lib/permissions'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { WORKSPACE_ROLES } from '@/lib/roles'

const configurableRoles = WORKSPACE_ROLES.filter((role) => role !== 'Admin')

const validPermission = (value: string) =>
  PERMISSION_CATALOG.some((item) => item.key === value)

const roleChangeSchema = z.object({
  role: z.string().trim().min(2).max(60).refine(
    (value) => value.toLowerCase() !== 'admin',
  ),
  permissionKey: z.string().refine(validPermission),
  allowed: z.boolean(),
}).strict()

const userChangeSchema = z.object({
  userId: z.number().int().positive(),
  permissionKey: z.string().refine(validPermission),
  effect: z.enum(['allow', 'deny', 'inherit']),
}).strict()

const updateSchema = z.discriminatedUnion('scope', [
  z.object({
    scope: z.literal('role'),
    ...roleChangeSchema.shape,
  }).strict(),

  z.object({
    scope: z.literal('user'),
    ...userChangeSchema.shape,
  }).strict(),

  z.object({
    scope: z.literal('batch'),
    roleChanges: z.array(roleChangeSchema).max(500),
    userChanges: z.array(userChangeSchema).max(500),
  }).strict(),
]).refine(
  (value) =>
    value.scope !== 'batch' ||
    value.roleChanges.length + value.userChanges.length > 0,
  {
    message: 'At least one permission change is required.',
  },
)

function toBoolean(value: unknown): boolean {
  return (
    value === true ||
    value === 't' ||
    value === 'true' ||
    value === 1
  )
}

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { success: false, message },
    {
      status,
      headers: { 'Cache-Control': 'no-store' },
    },
  )
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const authError = await authorizeApiRequest(request, 'workspace.manage')
    if (authError) return authError

    const user = await getAuthUser(request)

    if (!user) return jsonError('Authentication required', 401)

    if (user.role !== 'Admin') {
      return jsonError('Only an Admin can manage workspace permissions', 403)
    }

    return runWithTenantDbContext(user.tenantId, async () => {
      try {
        const [users, roleOverrides, userOverrides, customRoles] = await Promise.all([
          pool.query(
            `SELECT id, name, email, role, status
             FROM users
             WHERE tenant_id = $1 AND role <> 'Admin'
             ORDER BY name`,
            [user.tenantId],
          ),

          pool.query(
            `SELECT role, permission_key, allowed
             FROM workspace_role_permissions
             WHERE tenant_id = $1
             ORDER BY role, permission_key`,
            [user.tenantId],
          ),

          pool.query(
            `SELECT user_id, permission_key, effect
             FROM workspace_user_permissions
             WHERE tenant_id = $1
             ORDER BY user_id, permission_key`,
            [user.tenantId],
          ),

          pool.query(
            `SELECT name
             FROM workspace_custom_roles
             WHERE tenant_id = $1 AND is_active = TRUE
             ORDER BY name`,
            [user.tenantId],
          ),
        ])

        return NextResponse.json(
          {
            success: true,
            roles: [...configurableRoles, ...customRoles.rows.map((row) => row.name)],
            permissions: PERMISSION_CATALOG,

            users: users.rows.map((row) => ({
              ...row,
              id: Number(row.id),
            })),

            roleOverrides: roleOverrides.rows.map((row) => ({
              role: row.role,
              permission_key: row.permission_key,
              allowed: toBoolean(row.allowed),
            })),

            userOverrides: userOverrides.rows.map((row) => ({
              user_id: Number(row.user_id),
              permission_key: row.permission_key,
              effect: row.effect,
            })),
          },
          {
            headers: { 'Cache-Control': 'no-store' },
          },
        )
      } catch (error) {
        console.error('Permissions GET error:', error)
        return jsonError('Could not load workspace permissions', 500)
      }
    })
  })
}

export async function PATCH(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const authError = await authorizeApiRequest(request, 'workspace.manage')
    if (authError) return authError

    if (!hasSameOrigin(request)) {
      return jsonError('Invalid request origin', 403)
    }

    const user = await getAuthUser(request)

    if (!user) return jsonError('Authentication required', 401)

    if (user.role !== 'Admin') {
      return jsonError('Only an Admin can manage workspace permissions', 403)
    }

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return jsonError('Invalid JSON body', 400)
    }

    const parsed = updateSchema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid permission update',
          errors: parsed.error.flatten(),
        },
        {
          status: 400,
          headers: { 'Cache-Control': 'no-store' },
        },
      )
    }

    return runWithTenantDbContext(user.tenantId, async () => {
      const client = await pool.connect()

      try {
        await client.query('BEGIN')

        // Serialize permission updates with custom-role and user-role changes.
        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [user.tenantId, 20261123],
        )

        const value = parsed.data

        const roleChanges =
          value.scope === 'role'
            ? [{
                role: value.role,
                permissionKey: value.permissionKey,
                allowed: value.allowed,
              }]
            : value.scope === 'batch'
              ? value.roleChanges
              : []

        const userChanges =
          value.scope === 'user'
            ? [{
                userId: value.userId,
                permissionKey: value.permissionKey,
                effect: value.effect,
              }]
            : value.scope === 'batch'
              ? value.userChanges
              : []

        const requestedRoles = [
          ...new Set(roleChanges.map((item) => item.role)),
        ]

        for (const roleName of requestedRoles) {
          if (configurableRoles.includes(roleName as (typeof configurableRoles)[number])) {
            continue
          }

          const exists = await client.query(
            `SELECT 1
             FROM workspace_custom_roles
             WHERE tenant_id = $1
               AND name = $2
               AND is_active = TRUE`,
            [user.tenantId, roleName],
          )

          if (!exists.rowCount) {
            await client.query('ROLLBACK')
            return jsonError(
              `Custom role '${roleName}' does not exist in this workspace.`,
              400,
            )
          }
        }

        for (const change of roleChanges) {
          await client.query(
            `INSERT INTO workspace_role_permissions
             (tenant_id, role, permission_key, allowed, updated_by, updated_at)
             VALUES ($1, $2, $3, $4, $5, NOW())
             ON CONFLICT (tenant_id, role, permission_key)
             DO UPDATE SET
               allowed = EXCLUDED.allowed,
               updated_by = EXCLUDED.updated_by,
               updated_at = NOW()`,
            [
              user.tenantId,
              change.role,
              change.permissionKey,
              change.allowed,
              user.id,
            ],
          )

          await writeAuditEvent(client, {
            tenantId: user.tenantId,
            actorId: user.id,
            action: 'permissions.role.updated',
            entityType: 'workspace_role_permission',
            entityId: `${change.role}:${change.permissionKey}`,
            metadata: {
              role: change.role,
              permissionKey: change.permissionKey,
              allowed: change.allowed,
            },
          })
        }

        for (const change of userChanges) {
          const target = await client.query(
            `SELECT id, role
             FROM users
             WHERE id = $1 AND tenant_id = $2
             FOR UPDATE`,
            [change.userId, user.tenantId],
          )

          if (!target.rowCount) {
            await client.query('ROLLBACK')
            return jsonError('Target user was not found in this workspace.', 404)
          }

          if (target.rows[0].role === 'Admin') {
            await client.query('ROLLBACK')
            return jsonError('Admin permissions cannot be overridden.', 403)
          }

          if (change.effect === 'inherit') {
            await client.query(
              `DELETE FROM workspace_user_permissions
               WHERE tenant_id = $1
                 AND user_id = $2
                 AND permission_key = $3`,
              [
                user.tenantId,
                change.userId,
                change.permissionKey,
              ],
            )
          } else {
            await client.query(
              `INSERT INTO workspace_user_permissions
               (tenant_id, user_id, permission_key, effect, updated_by, updated_at)
               VALUES ($1, $2, $3, $4, $5, NOW())
               ON CONFLICT (tenant_id, user_id, permission_key)
               DO UPDATE SET
                 effect = EXCLUDED.effect,
                 updated_by = EXCLUDED.updated_by,
                 updated_at = NOW()`,
              [
                user.tenantId,
                change.userId,
                change.permissionKey,
                change.effect,
                user.id,
              ],
            )
          }

          await writeAuditEvent(client, {
            tenantId: user.tenantId,
            actorId: user.id,
            action: 'permissions.user.updated',
            entityType: 'workspace_user_permission',
            entityId: `${change.userId}:${change.permissionKey}`,
            metadata: {
              userId: change.userId,
              permissionKey: change.permissionKey,
              effect: change.effect,
            },
          })
        }

        await client.query('COMMIT')

        return NextResponse.json(
          {
            success: true,
            message: 'All permission changes saved successfully',
            saved: roleChanges.length + userChanges.length,
          },
          {
            headers: { 'Cache-Control': 'no-store' },
          },
        )
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined)
        console.error('Permissions PATCH error:', error)

        return jsonError('Could not save permissions', 500)
      } finally {
        client.release()
      }
    })
  })
}
