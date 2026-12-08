import { withRequestTenant } from '@/lib/auth'
import { createHash, randomBytes } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { hasSameOrigin } from '@/lib/auth'
import { pool, runWithAuthLookup, setTenantDbContext, runWithPublicDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { sendPasswordResetEmail } from '@/lib/mail'
import { clientIp, isRateLimited } from '@/lib/rate-limit'
import { z } from 'zod'

const forgotSchema = z.object({
  email: z.string().trim().email().max(254),
}).strict()

const RESET_DURATION_MS = 30 * 60 * 1000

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
  const validation = forgotSchema.safeParse(body)
  if (!validation.success) {
    return NextResponse.json({ message: 'Enter a valid email' }, { status: 400 })
  }

  const genericResponse = {
    success: true,
    message: 'If this email is registered, a reset link has been sent.',
  }

  try {
    if (await isRateLimited(`forgot:${clientIp(request)}`, 5, 15 * 60 * 1000)) {
      return NextResponse.json(
        { message: 'Too many requests. Please try again later.' },
        { status: 429 },
      )
    }

    const result = await runWithAuthLookup(() => pool.query(
      `SELECT id, tenant_id, email FROM users
       WHERE LOWER(email) = LOWER($1) AND status = 'Active'
       LIMIT 1`,
      [validation.data.email],
    ))
    const user = result.rows[0]
    if (!user) return NextResponse.json(genericResponse)
    setTenantDbContext(Number(user.tenant_id))

    await pool.query(
      'DELETE FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL',
      [user.id],
    )

    const token = randomBytes(32).toString('hex')
    const tokenHash = createHash('sha256').update(token).digest('hex')
    const expiresAt = new Date(Date.now() + RESET_DURATION_MS)

    await pool.query(
      `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [user.id, tokenHash, expiresAt],
    )
    await writeAuditEvent(pool, {
      tenantId: Number(user.tenant_id),
      actorId: Number(user.id),
      action: 'auth.password_reset_requested',
      entityType: 'user',
      entityId: Number(user.id),
      metadata: {},
    })

    const resetUrl = `${new URL(request.url).origin}/reset-password?token=${token}`
    if (process.env.NODE_ENV !== 'production') {
      console.log('PASSWORD RESET LINK (dev only):', resetUrl)
    }

    try {
      await sendPasswordResetEmail(user.email, resetUrl)
    } catch (mailError) {
      console.error('Forgot password: email send failed:', mailError)
    }

    return NextResponse.json(genericResponse)
  } catch (error) {
    console.error('Forgot password error:', error)
    return NextResponse.json({ message: 'Unable to process request' }, { status: 500 })
  }

  })
  })
}
