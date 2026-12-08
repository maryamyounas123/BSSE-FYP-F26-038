import { createHash } from 'node:crypto'
import { isWorkspaceRole, type WorkspaceRole } from '@/lib/roles'
import { compare, hash } from 'bcryptjs'
import type { NextRequest } from 'next/server'
import { pool, runWithAuthLookup, runWithTenantDbContext } from '@/lib/db'
import {
  createSessionToken,
  SESSION_COOKIE,
  SESSION_DURATION_MS,
  REMEMBER_SESSION_DURATION_MS,
  verifySessionToken,
} from '@/lib/session-token'

export { SESSION_COOKIE, SESSION_DURATION_MS, REMEMBER_SESSION_DURATION_MS }

export type UserRole = WorkspaceRole

export type AuthUser = {
  id: number
  tenantId: number
  tenantName: string
  tenantSlug: string | null
  tenantLogoUrl: string | null
  employeeId: number | null
  name: string
  email: string
  role: UserRole
}

const managerRoles: UserRole[] = ['Admin', 'Portfolio Manager', 'Project Manager']

function isUserRole(value: unknown): value is UserRole {
  return isWorkspaceRole(value)
}

export function isManager(role: UserRole): boolean {
  return managerRoles.includes(role)
}

export async function createPasswordHash(password: string): Promise<string> {
  return hash(password, 12)
}

export async function authenticatePassword(
  email: string,
  password: string,
  expectedRole?: UserRole,
  expectedTenantSlug?: string,
  rememberMe = false,
): Promise<{ user: AuthUser; sessionToken: string; sessionDurationMs: number } | null> {
  const result = await runWithAuthLookup(() => pool.query(
    `SELECT u.id, u.tenant_id, t.name AS tenant_name, t.slug AS tenant_slug, ts.logo_url AS tenant_logo_url, u.employee_id, u.name, u.email, u.role,
            u.status, u.password_hash
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
     WHERE LOWER(u.email) = LOWER($1)
     LIMIT 1`,
    [email],
  ))
  const row = result.rows[0]
  if (
    !row ||
    row.status !== 'Active' ||
    !isUserRole(row.role) ||
    !(await compare(password, row.password_hash))
  ) return null
  if (expectedRole && row.role !== expectedRole) return null
  if (expectedTenantSlug && row.tenant_slug !== expectedTenantSlug) return null

  const tenantId = Number(row.tenant_id)
  const sessionDurationMs = rememberMe ? REMEMBER_SESSION_DURATION_MS : SESSION_DURATION_MS
  const sessionToken = await createSessionToken({
    userId: Number(row.id),
    tenantId,
    role: row.role,
    name: row.name,
  }, sessionDurationMs)

  const tokenHash = createHash('sha256').update(sessionToken).digest('hex')
  const expiresAt = new Date(Date.now() + sessionDurationMs)
  await runWithTenantDbContext(tenantId, () => pool.query(
    `INSERT INTO auth_sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [row.id, tokenHash, expiresAt],
  ))

  return {
    sessionToken,
    sessionDurationMs,
    user: {
      id: Number(row.id),
      tenantId,
      tenantName: row.tenant_name,
      tenantSlug: row.tenant_slug ?? null,
      tenantLogoUrl: row.tenant_logo_url ?? null,
      employeeId: row.employee_id === null ? null : Number(row.employee_id),
      name: row.name,
      email: row.email,
      role: row.role,
    },
  }
}

const authUserRequestCache = new WeakMap<NextRequest, Promise<AuthUser | null>>()

export function getAuthUser(request: NextRequest): Promise<AuthUser | null> {
  const cached = authUserRequestCache.get(request)
  if (cached) return cached
  const pending = loadAuthUser(request)
  authUserRequestCache.set(request, pending)
  return pending
}

async function loadAuthUser(request: NextRequest): Promise<AuthUser | null> {
  const token = request.cookies.get(SESSION_COOKIE)?.value
  if (!token) return null
  const claims = await verifySessionToken(token)
  if (!claims) return null
  const tenantId = Number(claims.tenantId)
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const result = await runWithTenantDbContext(tenantId, () => pool.query(
    `SELECT u.id, u.tenant_id, t.name AS tenant_name, t.slug AS tenant_slug, ts.logo_url AS tenant_logo_url, u.employee_id, u.name, u.email, u.role
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN tenants t ON t.id = u.tenant_id
     LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
     WHERE s.token_hash = $1
       AND s.expires_at > NOW()
       AND u.status = 'Active'
       AND u.id = $2
       AND u.tenant_id = $3
     LIMIT 1`,
    [tokenHash, claims.userId, tenantId],
  ))
  const row = result.rows[0]
  if (!row || !isUserRole(row.role)) return null
  return {
    id: Number(row.id),
    tenantId: Number(row.tenant_id),
    tenantName: row.tenant_name,
    tenantSlug: row.tenant_slug ?? null,
    tenantLogoUrl: row.tenant_logo_url ?? null,
    employeeId: row.employee_id === null ? null : Number(row.employee_id),
    name: row.name,
    email: row.email,
    role: row.role,
  }
}

export async function revokeSession(request: NextRequest): Promise<void> {
  const token = request.cookies.get(SESSION_COOKIE)?.value
  if (!token) return
  const claims = await verifySessionToken(token)
  if (!claims) return
  const tenantId = Number(claims.tenantId)
  const tokenHash = createHash('sha256').update(token).digest('hex')
  await runWithTenantDbContext(tenantId, () =>
    pool.query('DELETE FROM auth_sessions WHERE token_hash = $1 AND user_id = $2', [tokenHash, claims.userId]),
  )
}

export function hasSameOrigin(request: NextRequest): boolean {
  const origin = request.headers.get('origin')
  if (!origin) return false
  try {
    return new URL(origin).origin === new URL(request.url).origin
  } catch {
    return false
  }
}

export async function withRequestTenant<T>(request: NextRequest, fn: () => Promise<T>): Promise<T> {
  const user = await getAuthUser(request)
  if (user) {
    return runWithTenantDbContext(user.tenantId, fn)
  }
  return fn()
}
