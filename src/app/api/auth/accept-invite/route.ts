import { createHash } from 'node:crypto'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { createPasswordHash, hasSameOrigin } from '@/lib/auth'
import { pool, runWithAuthLookup, setTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { clientIp, isRateLimited } from '@/lib/rate-limit'
import { requiresEmployeeProfile, type WorkspaceRole } from '@/lib/roles'

const acceptSchema = z.object({
  token: z.string().min(32).max(128),
  name: z.string().trim().min(2).max(100),
  password: z.string().min(12).max(1024),
}).strict()

export async function GET(request: NextRequest) {
  try {
    if (await isRateLimited(`invite-preview:${clientIp(request)}`, 30, 15 * 60 * 1000)) {
      return NextResponse.json({ message: 'Too many invitation checks. Please try again later.' }, { status: 429 })
    }
  } catch (error) {
    console.error('Invite preview rate-limit check failed:', error)
    return NextResponse.json({ message: 'Invitation verification is temporarily unavailable.' }, { status: 503 })
  }
  const token = request.nextUrl.searchParams.get('token') ?? ''
  if (!/^[a-f0-9]{64}$/i.test(token)) return NextResponse.json({ message: 'Invitation link is invalid or expired' }, { status: 400 })
  const tokenHash = createHash('sha256').update(token).digest('hex')
  try {
    const result = await runWithAuthLookup(() => pool.query(
      `SELECT i.email, i.role, i.status, i.expires_at, t.name AS company_name
       FROM tenant_invites i JOIN tenants t ON t.id = i.tenant_id
       WHERE i.token_hash = $1 AND i.status = 'Pending' AND i.expires_at > NOW()
       LIMIT 1`, [tokenHash],
    ))
    if (!result.rowCount) return NextResponse.json({ message: 'Invitation link is invalid or expired' }, { status: 404 })
    return NextResponse.json({ success: true, invitation: result.rows[0] })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Invite preview error:', error)
    return NextResponse.json({ message: 'Unable to verify invitation' }, { status: 500 })
  }
}

export async function POST(request: NextRequest) {
  try {
    if (await isRateLimited(`invite-accept:${clientIp(request)}`, 10, 15 * 60 * 1000)) {
      return NextResponse.json({ message: 'Too many invitation attempts. Please try again later.' }, { status: 429 })
    }
  } catch (error) {
    console.error('Invite acceptance rate-limit check failed:', error)
    return NextResponse.json({ message: 'Invitation acceptance is temporarily unavailable.' }, { status: 503 })
  }
  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  let body: unknown
  try { body = await request.json() } catch { return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 }) }
  const parsed = acceptSchema.safeParse(body)
  if (!parsed.success) return NextResponse.json({ message: 'Enter your name and a password of at least 12 characters' }, { status: 400 })

  const tokenHash = createHash('sha256').update(parsed.data.token).digest('hex')
  let client: PoolClient | null = null
  try {
    const invitation = await runWithAuthLookup(() => pool.query(
      `SELECT i.id, i.tenant_id, i.employee_id, i.email, i.role,
              t.name AS company_name, t.slug AS workspace_slug
       FROM tenant_invites i JOIN tenants t ON t.id = i.tenant_id
       WHERE i.token_hash = $1 AND i.status = 'Pending' AND i.expires_at > NOW()
       LIMIT 1`, [tokenHash],
    ))
    if (!invitation.rowCount) return NextResponse.json({ message: 'Invitation link is invalid or expired' }, { status: 400 })

    const invite = invitation.rows[0]
    const existing = await runWithAuthLookup(() => pool.query('SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [invite.email]))
    if (existing.rowCount) return NextResponse.json({ message: 'This email already has an account. Please sign in instead.' }, { status: 409 })

    const tenantId = Number(invite.tenant_id)
    setTenantDbContext(tenantId)
    const passwordHash = await createPasswordHash(parsed.data.password)
    client = await pool.connect()
    await client.query('BEGIN')
    const locked = await client.query(
      `SELECT id, email, role FROM tenant_invites
       WHERE id = $1 AND tenant_id = $2 AND token_hash = $3
         AND status = 'Pending' AND expires_at > NOW()
       FOR UPDATE`, [invite.id, tenantId, tokenHash],
    )
    if (!locked.rowCount) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Invitation was already used or has expired' }, { status: 409 })
    }

    let employeeId: number | null = null
    if (requiresEmployeeProfile(invite.role as WorkspaceRole)) {
      if (invite.employee_id === null) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'This invitation has no linked employee profile. Ask the workspace Admin to create an employee profile and send a new invitation.' }, { status: 409 })
      }
      const employee = await client.query(
        `SELECT id FROM employees
         WHERE id = $1 AND tenant_id = $2
           AND NOT EXISTS (SELECT 1 FROM users WHERE employee_id = employees.id)
         FOR UPDATE`,
        [invite.employee_id, tenantId],
      )
      if (!employee.rowCount) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'The linked employee profile is no longer available. Ask an administrator to send a new invitation.' }, { status: 409 })
      }
      employeeId = Number(employee.rows[0].id)
      await client.query(
        `UPDATE employees SET name = $1 WHERE id = $2 AND tenant_id = $3`,
        [parsed.data.name, employeeId, tenantId],
      )
    }

    const created = await client.query(
      `INSERT INTO users (tenant_id, employee_id, name, email, password_hash, role, status)
       VALUES ($1, $2, $3, LOWER($4), $5, $6, 'Active') RETURNING id`,
      [tenantId, employeeId, parsed.data.name, invite.email, passwordHash, invite.role],
    )
    const userId = Number(created.rows[0].id)
    await client.query(
      `UPDATE tenant_invites SET status = 'Accepted', accepted_at = NOW(), token_hash = NULL
       WHERE id = $1 AND tenant_id = $2`, [invite.id, tenantId],
    )
    await writeAuditEvent(client, {
      tenantId, actorId: userId, action: 'user.invite_accepted', entityType: 'user', entityId: userId,
      metadata: { email: invite.email, role: invite.role },
    })
    await client.query('COMMIT')
    return NextResponse.json({ success: true, message: 'Invitation accepted. You can now sign in.', workspaceSlug: invite.workspace_slug })
  } catch (error) {
    unstable_rethrow(error)
    if (client) await client.query('ROLLBACK').catch(() => undefined)
    if (typeof error === 'object' && error && 'code' in error && error.code === '23505') {
      return NextResponse.json({ message: 'This email already has an account' }, { status: 409 })
    }
    console.error('Invite acceptance error:', error)
    return NextResponse.json({ message: 'Unable to accept invitation' }, { status: 500 })
  } finally {
    client?.release()
  }
}
