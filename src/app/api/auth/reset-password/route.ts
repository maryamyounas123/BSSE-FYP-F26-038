import { withRequestTenant } from '@/lib/auth'
import { createHash } from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import type { PoolClient } from 'pg'
import { createPasswordHash, hasSameOrigin, SESSION_COOKIE } from '@/lib/auth'
import { pool, runWithAuthLookup, runWithPublicDbContext } from '@/lib/db'
import { clientIp, isRateLimited } from '@/lib/rate-limit'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'

const resetSchema = z.object({
  token: z.string().min(32).max(128),
  password: z.string().min(12).max(1024),
}).strict()

function noStoreJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

export async function POST(request: NextRequest) {
  return runWithPublicDbContext(async () => {
    return withRequestTenant(request, async () => {
      if (!hasSameOrigin(request)) {
        return noStoreJson({ message: 'Invalid request origin' }, 403)
      }

      let body: unknown

      try {
        body = await request.json()
      } catch {
        return noStoreJson({ message: 'Invalid JSON body' }, 400)
      }

      const validation = resetSchema.safeParse(body)

      if (!validation.success) {
        return noStoreJson(
          { message: 'Password must be at least 12 characters' },
          400,
        )
      }

      try {
        if (await isRateLimited(`password-reset:${clientIp(request)}`, 10, 15 * 60 * 1000)) {
          return noStoreJson(
            { message: 'Too many reset attempts. Please try again later.' },
            429,
          )
        }
      } catch (error) {
        console.error('Password reset rate-limit check failed:', error)
        return noStoreJson(
          { message: 'Password reset is temporarily unavailable.' },
          503,
        )
      }

      const { token, password } = validation.data
      const tokenHash = createHash('sha256').update(token).digest('hex')
      const passwordHash = await createPasswordHash(password)

      let client: PoolClient | null = null

      try {
        const tokenOwner = await runWithAuthLookup(() =>
          pool.query(
            `SELECT t.user_id, u.tenant_id
             FROM password_reset_tokens t
             JOIN users u ON u.id = t.user_id
             WHERE t.token_hash = $1
               AND t.used_at IS NULL
               AND t.expires_at > NOW()
               AND u.status = 'Active'
             LIMIT 1`,
            [tokenHash],
          ),
        )

        if (!tokenOwner.rowCount) {
          return noStoreJson(
            { message: 'This reset link is invalid or has expired' },
            400,
          )
        }

        const tenantId = Number(tokenOwner.rows[0].tenant_id)
        const userId = Number(tokenOwner.rows[0].user_id)

        if (
          !Number.isSafeInteger(tenantId) ||
          tenantId <= 0 ||
          !Number.isSafeInteger(userId) ||
          userId <= 0
        ) {
          return noStoreJson(
            { message: 'This reset link is invalid or has expired' },
            400,
          )
        }

        client = await pool.connect()
        await client.query('BEGIN')

        await client.query(
          `SELECT
             set_config('app.tenant_id', $1, true),
             set_config('app.auth_lookup', 'false', true),
             set_config('app.tenant_create', 'false', true)`,
          [String(tenantId)],
        )

        const used = await client.query(
          `UPDATE password_reset_tokens
           SET used_at = NOW()
           WHERE token_hash = $1
             AND used_at IS NULL
             AND expires_at > NOW()
           RETURNING user_id`,
          [tokenHash],
        )

        if (
          used.rowCount !== 1 ||
          Number(used.rows[0].user_id) !== userId
        ) {
          await client.query('ROLLBACK')

          return noStoreJson(
            { message: 'This reset link is invalid or has expired' },
            400,
          )
        }

        const updatedUser = await client.query(
          `UPDATE users
           SET password_hash = $1
           WHERE id = $2
             AND tenant_id = $3
             AND status = 'Active'
           RETURNING id`,
          [passwordHash, userId, tenantId],
        )

        if (updatedUser.rowCount !== 1) {
          throw new Error(
            'Password reset user no longer belongs to the expected tenant',
          )
        }

        await client.query(
          'DELETE FROM auth_sessions WHERE user_id = $1',
          [userId],
        )

        await writeAuditEvent(client, {
          tenantId,
          actorId: userId,
          action: 'auth.password_reset',
          entityType: 'user',
          entityId: userId,
        })

        await client.query('COMMIT')

        const response = noStoreJson({
          success: true,
          message: 'Password updated. Please log in again on all devices.',
        })

        response.cookies.set(SESSION_COOKIE, '', {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'lax',
          path: '/',
          maxAge: 0,
        })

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

        return noStoreJson(
          { message: 'Unable to reset password' },
          500,
        )
      } finally {
        client?.release()
      }
    })
  })
}