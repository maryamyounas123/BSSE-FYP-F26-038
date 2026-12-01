import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import type { PoolClient } from 'pg'
import { createPasswordHash, hasSameOrigin, SESSION_COOKIE } from '@/lib/auth'
import { pool, runWithAuthLookup } from '@/lib/db'
import { clientIp, isRateLimited } from '@/lib/rate-limit'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'

const resetSchema = z.object({
  token: z.string().min(32).max(128),
  password: z.string().min(12).max(1024),
}).strict()

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = resetSchema.safeParse(body)
  if (!validation.success) {
    return NextResponse.json(
      { message: 'Password must be at least 12 characters' },
      { status: 400 },
    )
  }

  try {
    if (await isRateLimited(`password-reset:${clientIp(request)}`, 10, 15 * 60 * 1000)) {
      return NextResponse.json({ message: 'Too many reset attempts. Please try again later.' }, { status: 429 })
    }
  } catch (error) {
    console.error('Password reset rate-limit check failed:', error)
    return NextResponse.json({ message: 'Password reset is temporarily unavailable.' }, { status: 503 })
  }

  const { token, password } = validation.data
  const tokenHash = createHash('sha256').update(token).digest('hex')
  const passwordHash = await createPasswordHash(password)

  let client: PoolClient | null = null
  try {
    const tokenOwner = await runWithAuthLookup(() => pool.query(
      `SELECT t.user_id, u.tenant_id FROM password_reset_tokens t
       JOIN users u ON u.id = t.user_id
       WHERE t.token_hash = $1 AND t.used_at IS NULL AND t.expires_at > NOW()
       LIMIT 1`, [tokenHash],
    ))
    if (!tokenOwner.rowCount) return NextResponse.json({ message: 'This reset link is invalid or has expired' }, { status: 400 })
    const tenantId = Number(tokenOwner.rows[0].tenant_id)
    client = await pool.connect()
    await client.query('BEGIN')
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [String(tenantId)])

    const used = await client.query(
      `UPDATE password_reset_tokens
       SET used_at = NOW()
       WHERE token_hash = $1
         AND used_at IS NULL
         AND expires_at > NOW()
       RETURNING user_id`,
      [tokenHash],
    )
    if (used.rowCount === 0) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'This reset link is invalid or has expired' },
        { status: 400 },
      )
    }

    const userId = used.rows[0].user_id
    await client.query('UPDATE users SET password_hash = $1 WHERE id = $2', [passwordHash, userId])
    await client.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId])
    await writeAuditEvent(client, { tenantId, actorId: Number(userId), action: 'auth.password_reset', entityType: 'user', entityId: Number(userId) })

    await client.query('COMMIT')
    const response = NextResponse.json({ success: true, message: 'Password updated. Please log in again on all devices.' })
    response.cookies.set(SESSION_COOKIE, '', { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: 0 })
    return response
  } catch (error) {
    if (client) {
      try {
        await client.query('ROLLBACK')
      } catch (rollbackError) {
        console.error('Reset password rollback error:', rollbackError)
      }
    }
    console.error('Reset password error:', error)
    return NextResponse.json({ message: 'Unable to reset password' }, { status: 500 })
  } finally {
    client?.release()
  }
}