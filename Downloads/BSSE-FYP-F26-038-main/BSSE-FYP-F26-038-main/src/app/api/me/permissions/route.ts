import { withRequestTenant } from '@/lib/auth'

import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import {
  PERMISSION_CATALOG,
  defaultRolePermissions,
} from '@/lib/permission-catalog'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
  const authorizationError = await authorizeApiRequest(request)
  if (authorizationError) return authorizationError

  const user = await getAuthUser(request)

  if (!user) {
    return NextResponse.json(
      { message: 'Authentication required' },
      { status: 401 },
    )
  }

  try {
    if (user.role === 'Admin') {
      return NextResponse.json(
        {
          success: true,
          role: user.role,
          permissions: PERMISSION_CATALOG.map(
            (permission) => permission.key,
          ),
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    }

    const overrides = await runWithTenantDbContext(
      user.tenantId,
      () => pool.query<{
        permission_key: string
        effect: 'allow' | 'deny' | null
        allowed: boolean | null
        precedence: number
      }>(
        `SELECT permission_key, effect, NULL::boolean AS allowed, 1 AS precedence
         FROM workspace_user_permissions
         WHERE tenant_id = $1 AND user_id = $2
         UNION ALL
         SELECT permission_key, NULL::text AS effect, allowed, 2 AS precedence
         FROM workspace_role_permissions
         WHERE tenant_id = $1 AND role = $3
         ORDER BY precedence`,
        [user.tenantId, user.id, user.role],
      ),
    )

    const effectiveOverrides = new Map<string, boolean>()

    for (const row of overrides.rows) {
      if (!effectiveOverrides.has(row.permission_key)) {
        effectiveOverrides.set(
          row.permission_key,
          row.precedence === 1
            ? row.effect === 'allow'
            : Boolean(row.allowed),
        )
      }
    }

    const defaults = new Set(defaultRolePermissions(user.role))

    const permissions = PERMISSION_CATALOG
      .filter((permission) =>
        effectiveOverrides.has(permission.key)
          ? effectiveOverrides.get(permission.key) === true
          : defaults.has(permission.key),
      )
      .map((permission) => permission.key)

    return NextResponse.json(
      {
        success: true,
        role: user.role,
        permissions,
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    console.error('Current permissions GET error:', error)

    return NextResponse.json(
      { message: 'Could not load current permissions' },
      { status: 500 },
    )
  }

  })
}
