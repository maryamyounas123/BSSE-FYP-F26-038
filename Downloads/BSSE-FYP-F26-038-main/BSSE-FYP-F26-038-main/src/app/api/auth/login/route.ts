import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { authenticatePassword, hasSameOrigin, SESSION_COOKIE } from '@/lib/auth'
import { pool, runWithAuthLookup, runWithPublicDbContext, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { clientIp, isRateLimited, resetRateLimit } from '@/lib/rate-limit'
import { z } from 'zod'

const loginSchema = z.object({
  email: z.string().trim().email().max(254),
  password: z.string().min(1).max(1024),
  role: z.string().min(2).max(60).optional(),
  rememberMe: z.boolean().optional(),
  workspaceSlug: z.string().trim().min(1).max(180).optional(),
}).strict()

export async function POST(request: NextRequest) {
  return runWithPublicDbContext(async () => {
  return withRequestTenant(request, async () => {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = loginSchema.safeParse(body)
  if (!validation.success) {
    return NextResponse.json({ message: 'Enter a valid email and password' }, { status: 400 })
  }

  try {
    const rateKey = `login:${clientIp(request)}:${validation.data.email.toLowerCase()}`
    if (await isRateLimited(rateKey, 10, 15 * 60 * 1000)) {
      return NextResponse.json(
        { message: 'Too many attempts. Please try again in 15 minutes.' },
        { status: 429 },
      )
    }

    const authenticated = await authenticatePassword(
  validation.data.email,
  validation.data.password,
  validation.data.role,
  validation.data.workspaceSlug,
  validation.data.rememberMe === true,
)
if (!authenticated) {
  // Record failed attempts when the email belongs to a known workspace. Unknown
  // addresses are deliberately not written to a tenant audit stream.
  const attemptedUser = await runWithAuthLookup(() => pool.query(
    'SELECT id, tenant_id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
    [validation.data.email],
  ))
  if (attemptedUser.rowCount) {
    const tenantId = Number(attemptedUser.rows[0].tenant_id)

    await runWithTenantDbContext(tenantId, () => writeAuditEvent(pool, {
      tenantId,
      actorId: Number(attemptedUser.rows[0].id),
      action: 'auth.login_failed',
      entityType: 'user',
      entityId: Number(attemptedUser.rows[0].id),
      metadata: { reason: 'credentials_or_workspace_mismatch' },
    }))
  }
  return NextResponse.json({ message: 'Email, password or role is incorrect' }, { status: 401 })
}

    await resetRateLimit(rateKey)

const tenantId = Number(authenticated.user.tenantId)
const userId = Number(authenticated.user.id)

await runWithTenantDbContext(tenantId, () => writeAuditEvent(pool, {
  tenantId,
  actorId: userId,
  action: 'auth.login_succeeded',
  entityType: 'user',
  entityId: userId,
  metadata: {},
}))

    const response = NextResponse.json(
  { success: true },
  { headers: { 'Cache-Control': 'no-store' } },
)
    response.cookies.set(SESSION_COOKIE, authenticated.sessionToken, {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'lax',
  path: '/',
  ...(validation.data.rememberMe ? { maxAge: authenticated.sessionDurationMs / 1000 } : {}),
})
    return response
  } catch (error) {
    console.error('Authentication POST error:', error)
    return NextResponse.json({ message: 'Unable to sign in' }, { status: 500 })
  }

  })
  })
}
