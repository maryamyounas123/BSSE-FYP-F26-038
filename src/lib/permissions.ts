
import type { AuthUser } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import {
  defaultRolePermissions,
  type PermissionKey,
} from '@/lib/permission-catalog'

export {
  PERMISSION_CATALOG,
  defaultRolePermissions,
  permissionForPage,
} from '@/lib/permission-catalog'

export type { PermissionKey } from '@/lib/permission-catalog'

/** Resolves individual-user overrides first, then tenant role overrides, then safe code defaults. */
export async function hasPermission(
  user: AuthUser,
  permission: PermissionKey,
): Promise<boolean> {
  if (user.role === 'Admin') return true

  const result = await runWithTenantDbContext(
    user.tenantId,
    () =>
      pool.query<{
        user_effect: 'allow' | 'deny' | null
        role_allowed: boolean | null
      }>(
        `SELECT
           (SELECT effect
            FROM workspace_user_permissions
            WHERE tenant_id = $1
              AND user_id = $2
              AND permission_key = $3
            LIMIT 1) AS user_effect,
           (SELECT allowed
            FROM workspace_role_permissions
            WHERE tenant_id = $1
              AND role = $4
              AND permission_key = $3
            LIMIT 1) AS role_allowed`,
        [user.tenantId, user.id, permission, user.role],
      ),
  )

  const row = result.rows[0]

  if (row?.user_effect !== null && row?.user_effect !== undefined) {
    return row.user_effect === 'allow'
  }

  if (row?.role_allowed !== null && row?.role_allowed !== undefined) {
    return row.role_allowed
  }

  return defaultRolePermissions(user.role).includes(permission)
}
