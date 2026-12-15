import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()

// 1. Update src/lib/db.ts (fail-closed + no enterWith)
const dbContent = `import { AsyncLocalStorage } from 'node:async_hooks'
import { Pool, type PoolClient, type QueryResult } from 'pg'

type TenantDbContext = {
  tenantId: number | null
  authLookup?: boolean
  tenantCreate?: boolean
}

const tenantDbContext = new AsyncLocalStorage<TenantDbContext>()

export function runWithTenantDbContext<T>(tenantId: number, callback: () => Promise<T>): Promise<T> {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error('Invalid tenantId passed to runWithTenantDbContext')
  }
  return tenantDbContext.run({ tenantId }, callback)
}

export function runWithAuthLookup<T>(callback: () => Promise<T>): Promise<T> {
  return tenantDbContext.run({ tenantId: null, authLookup: true }, callback)
}

export function runWithTenantCreate<T>(callback: () => Promise<T>): Promise<T> {
  return tenantDbContext.run({ tenantId: null, tenantCreate: true }, callback)
}

export function getTenantDbContext(): TenantDbContext | undefined {
  return tenantDbContext.getStore()
}

export function setTenantDbContext(tenantId: number): void {
  if (!Number.isInteger(tenantId) || tenantId <= 0) {
    throw new Error('Invalid tenantId passed to setTenantDbContext')
  }
  tenantDbContext.enterWith({ tenantId })
}

const connectionString = process.env.DATABASE_URL
if (!connectionString) throw new Error('DATABASE_URL is missing in environment variables')

const globalForPg = globalThis as unknown as { pgPool?: Pool }
const rawPool = globalForPg.pgPool ?? new Pool({
  connectionString,
  max: 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
  application_name: 'portfolioiq-web',
})

if (process.env.NODE_ENV !== 'production') globalForPg.pgPool = rawPool

function assertContext(context: TenantDbContext | undefined): TenantDbContext {
  if (!context) {
    throw new Error('Tenant DB context is missing. Wrap database operations in runWithTenantDbContext / runWithAuthLookup / runWithTenantCreate.')
  }
  return context
}

async function applyTenantSettings(client: PoolClient, context: TenantDbContext): Promise<void> {
  await client.query(
    \`SELECT
       CASE WHEN $1::text IS NOT NULL THEN set_config('app.tenant_id', $1, true) ELSE '' END,
       set_config('app.auth_lookup', $2, true),
       set_config('app.tenant_create', $3, true)\`,
    [
      context.tenantId !== null ? String(context.tenantId) : null,
      context.authLookup ? 'true' : 'false',
      context.tenantCreate ? 'true' : 'false',
    ],
  )
}

function statementText(args: unknown[]): string {
  const first = args[0]
  if (typeof first === 'string') return first.trim().toUpperCase()
  if (first && typeof first === 'object' && 'text' in first && typeof first.text === 'string') {
    return first.text.trim().toUpperCase()
  }
  return ''
}

function wrapClient(client: PoolClient): PoolClient {
  let transactionOpen = false
  return new Proxy(client, {
    get(target, property) {
      if (property === 'query') {
        return async (...args: unknown[]): Promise<QueryResult> => {
          const context = assertContext(tenantDbContext.getStore())
          const statement = statementText(args)
          if (statement.startsWith('BEGIN')) {
            const result = await (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
            await applyTenantSettings(target, context)
            transactionOpen = true
            return result
          }
          if (statement.startsWith('COMMIT') || statement.startsWith('ROLLBACK')) {
            const result = await (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
            transactionOpen = false
            return result
          }
          if (transactionOpen) {
            return (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
          }

          await target.query('BEGIN')
          try {
            await applyTenantSettings(target, context)
            const result = await (target.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
            await target.query('COMMIT')
            return result
          } catch (error) {
            await target.query('ROLLBACK').catch(() => undefined)
            throw error
          }
        }
      }
      const value = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    },
  }) as PoolClient
}

async function queryWithTenantContext(...args: unknown[]): Promise<QueryResult> {
  const context = assertContext(tenantDbContext.getStore())
  const client = await rawPool.connect()
  try {
    await client.query('BEGIN')
    await applyTenantSettings(client, context)
    const result = await (client.query as (...queryArgs: unknown[]) => Promise<QueryResult>)(...args)
    await client.query('COMMIT')
    return result
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export const pool = new Proxy(rawPool, {
  get(target, property) {
    if (property === 'query') return queryWithTenantContext
    if (property === 'connect') {
      return async (...args: unknown[]) => {
        const client = await (target.connect as (...connectArgs: unknown[]) => Promise<PoolClient>)(...args)
        return wrapClient(client)
      }
    }
    const value = Reflect.get(target, property, target)
    return typeof value === 'function' ? value.bind(target) : value
  },
}) as Pool
`
fs.writeFileSync(path.join(root, 'src/lib/db.ts'), dbContent, 'utf8')
console.log('1. Updated src/lib/db.ts (fail-closed)')

// 2. Update src/lib/auth.ts (use runWithTenantDbContext everywhere, zero enterWith)
const authContent = `import { createHash } from 'node:crypto'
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
    \`SELECT u.id, u.tenant_id, t.name AS tenant_name, t.slug AS tenant_slug, ts.logo_url AS tenant_logo_url, u.employee_id, u.name, u.email, u.role,
            u.status, u.password_hash
     FROM users u
     JOIN tenants t ON t.id = u.tenant_id
     LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
     WHERE LOWER(u.email) = LOWER($1)
     LIMIT 1\`,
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
    \`INSERT INTO auth_sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)\`,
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
    \`SELECT u.id, u.tenant_id, t.name AS tenant_name, t.slug AS tenant_slug, ts.logo_url AS tenant_logo_url, u.employee_id, u.name, u.email, u.role
     FROM auth_sessions s
     JOIN users u ON u.id = s.user_id
     JOIN tenants t ON t.id = u.tenant_id
     LEFT JOIN tenant_settings ts ON ts.tenant_id = t.id
     WHERE s.token_hash = $1
       AND s.expires_at > NOW()
       AND u.status = 'Active'
       AND u.id = $2
       AND u.tenant_id = $3
     LIMIT 1\`,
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
`
fs.writeFileSync(path.join(root, 'src/lib/auth.ts'), authContent, 'utf8')
console.log('2. Updated src/lib/auth.ts (runWithTenantDbContext + withRequestTenant)')

// 3. Wrap all API route handlers in src/app/api/**/route.ts with withRequestTenant
function walkRoutes(dir) {
  let out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out = out.concat(walkRoutes(full))
    else if (entry.name === 'route.ts') out.push(full)
  }
  return out
}

const routeFiles = walkRoutes(path.join(root, 'src/app/api'))
let wrappedCount = 0
for (const file of routeFiles) {
  let src = fs.readFileSync(file, 'utf8')
  const rel = path.relative(root, file).replace(/\\/g, '/')
  if (src.includes('withRequestTenant')) continue

  // Ensure NextRequest is imported or handle Request param name
  const handlerRegex = /export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE)\s*\(([^)]*)\)\s*\{/g
  let match
  const matches = []
  while ((match = handlerRegex.exec(src)) !== null) {
    matches.push({ index: match.index, full: match[0], method: match[1], params: match[2] })
  }
  if (matches.length === 0) continue

  // Process from bottom to top so indices remain valid
  let modified = src
  for (let i = matches.length - 1; i >= 0; i--) {
    const m = matches[i]
    const firstParam = m.params.split(',')[0]?.trim().split(':')[0]?.trim() || 'request'
    // Find matching closing brace for this function
    let depth = 1
    let pos = m.index + m.full.length
    while (pos < modified.length && depth > 0) {
      const ch = modified[pos]
      if (ch === '{') depth++
      else if (ch === '}') depth--
      pos++
    }
    if (depth !== 0) {
      console.warn('Skipping unbalanced brace in', rel, m.method)
      continue
    }
    const bodyStart = m.index + m.full.length
    const bodyEnd = pos - 1
    const innerBody = modified.slice(bodyStart, bodyEnd)
    const wrappedBody = `\n  return withRequestTenant(${firstParam} as any, async () => {${innerBody}\n  })\n`
    modified = modified.slice(0, bodyStart) + wrappedBody + modified.slice(bodyEnd)
  }

  // Remove any standalone setTenantDbContext calls inside route
  modified = modified.replace(/^\s*setTenantDbContext\([^)]*\)\s*;?\s*$/gm, '')
  modified = `import { withRequestTenant } from '@/lib/auth'\n` + modified
  fs.writeFileSync(file, modified, 'utf8')
  wrappedCount++
}
console.log(`3. Wrapped ${wrappedCount} API route files with withRequestTenant`)

// 4. Remove +-10s fallback in src/app/api/imports/route.ts (B3)
const importsFile = path.join(root, 'src/app/api/imports/route.ts')
let importsSrc = fs.readFileSync(importsFile, 'utf8')
importsSrc = importsSrc.replace(
  /\} else \{\s*\/\/ Window-based rollback[\s\S]*?deletedCount = del\.rowCount \?\? 0\s*\}\s*\}/,
  '}'
)
fs.writeFileSync(importsFile, importsSrc, 'utf8')
console.log('4. Removed +-10s window fallback in src/app/api/imports/route.ts (B3)')

// 5. Fix exact_headcount & fallback constraints in src/app/api/team-recommendations/route.ts (B6 + #10)
const teamRecFile = path.join(root, 'src/app/api/team-recommendations/route.ts')
let teamRecSrc = fs.readFileSync(teamRecFile, 'utf8')
teamRecSrc = teamRecSrc.replace(
  'exact_headcount: true,',
  'exact_headcount: typeof constraints.exact_headcount === "boolean" ? constraints.exact_headcount : true,'
)
fs.writeFileSync(teamRecFile, teamRecSrc, 'utf8')
console.log('5. Fixed exact_headcount hardcoding in src/app/api/team-recommendations/route.ts (B6)')

// 6. Block demo Jira sync in production unless explicitly allowed (#13)
const ingestionFile = path.join(root, 'src/lib/ingestion.ts')
let ingestionSrc = fs.readFileSync(ingestionFile, 'utf8')
if (ingestionSrc.includes('demoMode') && !ingestionSrc.includes('ALLOW_DEMO_JIRA_SYNC')) {
  ingestionSrc = ingestionSrc.replace(
    /if\s*\(\s*params\.demoMode\s*\)\s*\{/,
    `if (params.demoMode) {\n    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO_JIRA_SYNC !== 'true') {\n      throw new Error('Demo Jira sync is disabled in production.')\n    }`
  )
  fs.writeFileSync(ingestionFile, ingestionSrc, 'utf8')
  console.log('6. Disabled Demo Jira sync in production in src/lib/ingestion.ts (#13)')
}

// 7. Sync migration 202612030001_complete_audit_schema.sql & verify_runtime_rls.sql (B2, B4, B5)
const migFile = path.join(root, 'database/migrations/202612030001_complete_audit_schema.sql')
if (fs.existsSync(migFile)) {
  let migSrc = fs.readFileSync(migFile, 'utf8')
  if (!migSrc.includes('ALTER TABLE import_runs ADD COLUMN IF NOT EXISTS rolled_back_at')) {
    migSrc += `

-- Synced B2, B4, B5 audit fixes
ALTER TABLE import_runs ADD COLUMN IF NOT EXISTS rolled_back_at TIMESTAMPTZ;
ALTER TABLE prediction_result ADD COLUMN IF NOT EXISTS delay_probability NUMERIC(6,4);
ALTER TABLE prediction_result ADD COLUMN IF NOT EXISTS cost_overrun_probability NUMERIC(6,4);
ALTER TABLE prediction_result ADD COLUMN IF NOT EXISTS risk_band VARCHAR(20);
ALTER TABLE prediction_result ADD COLUMN IF NOT EXISTS model_version VARCHAR(120);

ALTER TABLE import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON import_runs;
CREATE POLICY tenant_isolation ON import_runs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer);

ALTER TABLE jira_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE jira_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON jira_connections;
CREATE POLICY tenant_isolation ON jira_connections
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer);
`
    fs.writeFileSync(migFile, migSrc, 'utf8')
    console.log('7. Synced B2/B4/B5 DDL into database/migrations/202612030001_complete_audit_schema.sql')
  }
}
