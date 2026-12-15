
import { withRequestTenant } from '@/lib/auth'
import { createHash, randomBytes } from 'node:crypto'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithAuthLookup, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { sendWorkspaceInviteEmail } from '@/lib/mail'
import { onboardingOptions as o } from '@/lib/onboarding-options'
import { requiresEmployeeProfile, type WorkspaceRole } from '@/lib/roles'
import { isRateLimited } from '@/lib/rate-limit'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const schema = z.object({
  email: z.string().trim().email().max(254),
  role: z.string().trim().min(2).max(60),
  employee_id: z.number().int().positive().nullable().optional(),
}).strict()

const INVITE_DURATION_DAYS = 7

async function admin(request: NextRequest) {
  const user = await getAuthUser(request)

  if (!user) {
    return {
      error: NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 },
      ),
    }
  }

  return { user }
}

async function applyTransactionTenant(
  client: PoolClient,
  tenantId: number,
): Promise<void> {
  await client.query(
    `SELECT
       set_config('app.tenant_id', $1, true),
       set_config('app.auth_lookup', 'false', true),
       set_config('app.tenant_create', 'false', true)`,
    [String(tenantId)],
  )
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'users.view')
    if (apiAuthorizationError) return apiAuthorizationError

    const { user, error } = await admin(request)
    if (!user) return error

    return runWithTenantDbContext(user.tenantId, async () => {
      try {
        const { rows } = await pool.query(
          `SELECT i.id, i.email, i.role, i.status, i.employee_id,
                  e.name AS employee_name,
                  i.created_at, i.expires_at, i.accepted_at,
                  (i.expires_at IS NULL OR i.expires_at <= NOW()) AS expired
           FROM tenant_invites i
           LEFT JOIN employees e
             ON e.id = i.employee_id
            AND e.tenant_id = i.tenant_id
           WHERE i.tenant_id = $1
           ORDER BY i.created_at DESC`,
          [user.tenantId],
        )

        return NextResponse.json(
          { success: true, invites: rows },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      } catch (error) {
        console.error('Invites GET error:', error)
        return NextResponse.json(
          { message: 'Failed to load invitations' },
          { status: 500 },
        )
      }
    })
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'users.manage')
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json(
        { message: 'Invalid request origin' },
        { status: 403 },
      )
    }

    const { user, error } = await admin(request)
    if (!user) return error

    return runWithTenantDbContext(user.tenantId, async () => {
      try {
        if (
          await isRateLimited(
            `invite-create:${user.tenantId}:${user.id}`,
            20,
            60 * 60 * 1000,
          )
        ) {
          return NextResponse.json(
            { message: 'Invitation limit reached. Try again later.' },
            { status: 429 },
          )
        }
      } catch (rateLimitError) {
        console.error('Invite creation rate-limit check failed:', rateLimitError)
        return NextResponse.json(
          { message: 'Invitation service is temporarily unavailable.' },
          { status: 503 },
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
          { message: 'Enter a valid email and role' },
          { status: 400 },
        )
      }

      const email = parsed.data.email.toLowerCase()
      const role = parsed.data.role
      const employeeId = parsed.data.employee_id ?? null

      if (user.role !== 'Admin' && role !== 'Team Member') {
        return NextResponse.json(
          { message: 'Only an Admin can assign this workspace role.' },
          { status: 403 },
        )
      }

      if (role === 'Admin' && user.role !== 'Admin') {
        return NextResponse.json(
          { message: 'Only an existing Admin can invite another Admin' },
          { status: 403 },
        )
      }

      if (
        !requiresEmployeeProfile(role as WorkspaceRole) &&
        employeeId !== null
      ) {
        return NextResponse.json(
          { message: 'This workspace role cannot be linked to an employee profile.' },
          { status: 400 },
        )
      }

      if (
        requiresEmployeeProfile(role as WorkspaceRole) &&
        employeeId === null
      ) {
        return NextResponse.json(
          {
            message: 'Create the employee profile in People first, then link it to this invitation.',
          },
          { status: 400 },
        )
      }

      const existing = await runWithAuthLookup(() =>
        pool.query(
          'SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
          [email],
        ),
      )

      if (existing.rowCount) {
        return NextResponse.json(
          { message: 'This email already has an account' },
          { status: 409 },
        )
      }

      const token = randomBytes(32).toString('hex')
      const tokenHash = createHash('sha256').update(token).digest('hex')
      const expiresAt = new Date(
        Date.now() + INVITE_DURATION_DAYS * 24 * 60 * 60 * 1000,
      )
      const inviteUrl = `${new URL(request.url).origin}/accept-invite?token=${token}`

      let client: PoolClient | null = null

      try {
        client = await pool.connect()
        await client.query('BEGIN')
        await applyTransactionTenant(client, user.tenantId)

        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [user.tenantId, 20261123],
        )

        if (!(o.inviteRoles as readonly string[]).includes(role)) {
          const customRole = await client.query(
            `SELECT 1
             FROM workspace_custom_roles
             WHERE tenant_id = $1
               AND name = $2
               AND is_active = TRUE`,
            [user.tenantId, role],
          )

          if (!customRole.rowCount) {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { message: 'Select a built-in or active custom workspace role.' },
              { status: 400 },
            )
          }
        }

        if (employeeId !== null) {
          const employee = await client.query(
            `SELECT e.id
             FROM employees e
             WHERE e.id = $1
               AND e.tenant_id = $2
               AND NOT EXISTS (
                 SELECT 1
                 FROM users u
                 WHERE u.employee_id = e.id
                   AND u.tenant_id = e.tenant_id
               )
               AND NOT EXISTS (
                 SELECT 1
                 FROM tenant_invites i
                 WHERE i.tenant_id = e.tenant_id
                   AND i.employee_id = e.id
                   AND i.status = 'Pending'
                   AND i.expires_at > NOW()
               )
             FOR UPDATE`,
            [employeeId, user.tenantId],
          )

          if (!employee.rowCount) {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { message: 'Employee profile is not available for linking' },
              { status: 409 },
            )
          }
        }

        const pending = await client.query(
          `SELECT id
           FROM tenant_invites
           WHERE tenant_id = $1
             AND LOWER(email) = LOWER($2)
             AND status = 'Pending'
             AND expires_at > NOW()
           LIMIT 1`,
          [user.tenantId, email],
        )

        if (pending.rowCount) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'This email already has a pending invitation' },
            { status: 409 },
          )
        }

        const inserted = await client.query(
          `INSERT INTO tenant_invites
           (tenant_id, employee_id, email, role, token_hash, expires_at, invited_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, email, role, employee_id, status, expires_at`,
          [
            user.tenantId,
            employeeId,
            email,
            role,
            tokenHash,
            expiresAt,
            user.id,
          ],
        )

        const invite = inserted.rows[0]

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'user.invited',
          entityType: 'tenant_invite',
          entityId: invite.id,
          metadata: { email, role },
        })

        await client.query('COMMIT')
        client.release()
        client = null

        try {
          const emailSent = await sendWorkspaceInviteEmail(
            email,
            inviteUrl,
            user.tenantName,
            role,
          )

          return NextResponse.json(
            { success: true, invite, inviteUrl, emailSent },
            { status: 201, headers: { 'Cache-Control': 'no-store' } },
          )
        } catch (mailError) {
          console.error('Invitation email delivery failed:', mailError)

          return NextResponse.json(
            {
              success: true,
              invite,
              inviteUrl,
              emailSent: false,
              message: 'Invitation created, but email delivery failed. Copy the invitation link and share it securely.',
            },
            { status: 201, headers: { 'Cache-Control': 'no-store' } },
          )
        }
      } catch (e) {
        unstable_rethrow(e)

        if (client) {
          await client.query('ROLLBACK').catch(() => undefined)
        }

        if (
          typeof e === 'object' &&
          e !== null &&
          'code' in e &&
          e.code === '23505'
        ) {
          return NextResponse.json(
            { message: 'This email is already invited or has an account' },
            { status: 409 },
          )
        }

        console.error('Invites POST error:', e)

        return NextResponse.json(
          { message: 'Failed to add invite' },
          { status: 500 },
        )
      } finally {
        client?.release()
      }
    })
  })
}

export async function DELETE(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'users.manage')
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json(
        { message: 'Invalid request origin' },
        { status: 403 },
      )
    }

    const { user, error } = await admin(request)
    if (!user) return error

    return runWithTenantDbContext(user.tenantId, async () => {
      const id = Number(request.nextUrl.searchParams.get('id'))

      if (!Number.isSafeInteger(id) || id <= 0) {
        return NextResponse.json(
          { message: 'Invalid invite id' },
          { status: 400 },
        )
      }

      const client = await pool.connect()

      try {
        await client.query('BEGIN')
        await applyTransactionTenant(client, user.tenantId)

        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [user.tenantId, 20261123],
        )

        const existing = await client.query(
          `SELECT id, role, email
           FROM tenant_invites
           WHERE id = $1 AND tenant_id = $2
           FOR UPDATE`,
          [id, user.tenantId],
        )

        if (!existing.rowCount) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'Invitation not found' },
            { status: 404 },
          )
        }

        if (
          existing.rows[0].role === 'Admin' &&
          user.role !== 'Admin'
        ) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'Only an Admin can revoke an Admin invitation' },
            { status: 403 },
          )
        }

        await client.query(
          `DELETE FROM tenant_invites
           WHERE id = $1 AND tenant_id = $2`,
          [id, user.tenantId],
        )

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'user.invite_revoked',
          entityType: 'tenant_invite',
          entityId: id,
          metadata: { email: existing.rows[0].email },
        })

        await client.query('COMMIT')

        return NextResponse.json(
          { success: true },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      } catch (error) {
        unstable_rethrow(error)
        await client.query('ROLLBACK').catch(() => undefined)
        console.error('Invite DELETE error:', error)

        return NextResponse.json(
          { message: 'Failed to revoke invitation' },
          { status: 500 },
        )
      } finally {
        client.release()
      }
    })
  })
}
