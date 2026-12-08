
import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { compare } from 'bcryptjs'
import { z } from 'zod'
import {
  createPasswordHash,
  getAuthUser,
  hasSameOrigin,
  SESSION_COOKIE,
} from '@/lib/auth'
import { pool } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const schema = z.object({
  currentPassword: z.string().min(1).max(1024),
  newPassword: z.string().min(12).max(1024),
}).strict().refine(
  value => value.currentPassword !== value.newPassword,
  {
    message: 'Choose a password different from your current password.',
  },
)

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    if (!hasSameOrigin(request)) {
      return NextResponse.json(
        { message: 'Invalid request origin' },
        { status: 403 },
      )
    }

    const authorizationError = await authorizeApiRequest(request)
    if (authorizationError) return authorizationError

    const user = await getAuthUser(request)

    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 },
      )
    }

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { message: 'Invalid JSON body' },
        { status: 400 },
      )
    }

    const parsed = schema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json(
        {
          message: 'New password must contain at least 12 characters and differ from the current password.',
        },
        { status: 400 },
      )
    }

    const client = await pool.connect()

    try {
      await client.query('BEGIN')

      await client.query(
        `SELECT
           set_config('app.tenant_id', $1, true),
           set_config('app.auth_lookup', 'false', true),
           set_config('app.tenant_create', 'false', true)`,
        [String(user.tenantId)],
      )

      const current = await client.query(
        `SELECT password_hash
         FROM users
         WHERE id = $1
           AND tenant_id = $2
           AND status = 'Active'
         FOR UPDATE`,
        [user.id, user.tenantId],
      )

      if (
        !current.rowCount ||
        !(await compare(
          parsed.data.currentPassword,
          current.rows[0].password_hash,
        ))
      ) {
        await client.query('ROLLBACK')

        return NextResponse.json(
          { message: 'Current password is incorrect.' },
          { status: 400 },
        )
      }

      const passwordHash = await createPasswordHash(
        parsed.data.newPassword,
      )

      const updated = await client.query(
        `UPDATE users
         SET password_hash = $1
         WHERE id = $2
           AND tenant_id = $3
         RETURNING id`,
        [passwordHash, user.id, user.tenantId],
      )

      if (!updated.rowCount) {
        throw new Error('Account not found while changing password.')
      }

      await client.query(
        'DELETE FROM auth_sessions WHERE user_id = $1',
        [user.id],
      )

      await writeAuditEvent(client, {
        tenantId: user.tenantId,
        actorId: user.id,
        action: 'auth.password_changed',
        entityType: 'user',
        entityId: user.id,
      })

      await client.query('COMMIT')

      const response = NextResponse.json(
        {
          success: true,
          message: 'Password changed. Please sign in again on all devices.',
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )

      response.cookies.set(SESSION_COOKIE, '', {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 0,
      })

      return response
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)

      console.error('Change password error:', error)

      return NextResponse.json(
        { message: 'Unable to change password.' },
        {
          status: 500,
          headers: { 'Cache-Control': 'no-store' },
        },
      )
    } finally {
      client.release()
    }
  })
}
