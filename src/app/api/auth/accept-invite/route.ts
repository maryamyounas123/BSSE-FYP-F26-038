
import { withRequestTenant } from '@/lib/auth'
import { createHash } from 'node:crypto'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { createPasswordHash, hasSameOrigin } from '@/lib/auth'
import { pool, runWithAuthLookup, runWithPublicDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { clientIp, isRateLimited } from '@/lib/rate-limit'
import { onboardingOptions as o } from '@/lib/onboarding-options'
import { requiresEmployeeProfile, type WorkspaceRole } from '@/lib/roles'

const acceptSchema = z.object({
  token: z.string().min(32).max(128),
  name: z.string().trim().min(2).max(100),
  password: z.string().min(12).max(1024),
}).strict()

export async function GET(request: NextRequest) {
  return runWithPublicDbContext(async () => {
    return withRequestTenant(request, async () => {
      try {
        if (
          await isRateLimited(
            `invite-preview:${clientIp(request)}`,
            30,
            15 * 60 * 1000,
          )
        ) {
          return NextResponse.json(
            { message: 'Too many invitation checks. Please try again later.' },
            { status: 429 },
          )
        }
      } catch (error) {
        console.error('Invite preview rate-limit check failed:', error)
        return NextResponse.json(
          { message: 'Invitation verification is temporarily unavailable.' },
          { status: 503 },
        )
      }

      const token = request.nextUrl.searchParams.get('token') ?? ''

      if (!/^[a-f0-9]{64}$/i.test(token)) {
        return NextResponse.json(
          { message: 'Invitation link is invalid or expired' },
          { status: 400 },
        )
      }

      const tokenHash = createHash('sha256').update(token).digest('hex')

      try {
        const result = await runWithAuthLookup(() =>
          pool.query(
            `SELECT i.email, i.role, i.status, i.expires_at,
                    t.name AS company_name
             FROM tenant_invites i
             JOIN tenants t ON t.id = i.tenant_id
             WHERE i.token_hash = $1
               AND i.status = 'Pending'
               AND i.expires_at > NOW()
             LIMIT 1`,
            [tokenHash],
          ),
        )

        if (!result.rowCount) {
          return NextResponse.json(
            { message: 'Invitation link is invalid or expired' },
            { status: 404 },
          )
        }

        return NextResponse.json(
          { success: true, invitation: result.rows[0] },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      } catch (error) {
        unstable_rethrow(error)
        console.error('Invite preview error:', error)

        return NextResponse.json(
          { message: 'Unable to verify invitation' },
          { status: 500 },
        )
      }
    })
  })
}

export async function POST(request: NextRequest) {
  return runWithPublicDbContext(async () => {
    return withRequestTenant(request, async () => {
      try {
        if (
          await isRateLimited(
            `invite-accept:${clientIp(request)}`,
            10,
            15 * 60 * 1000,
          )
        ) {
          return NextResponse.json(
            { message: 'Too many invitation attempts. Please try again later.' },
            { status: 429 },
          )
        }
      } catch (error) {
        console.error('Invite acceptance rate-limit check failed:', error)

        return NextResponse.json(
          { message: 'Invitation acceptance is temporarily unavailable.' },
          { status: 503 },
        )
      }

      if (!hasSameOrigin(request)) {
        return NextResponse.json(
          { message: 'Invalid request origin' },
          { status: 403 },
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

      const parsed = acceptSchema.safeParse(body)

      if (!parsed.success) {
        return NextResponse.json(
          { message: 'Enter your name and a password of at least 12 characters' },
          { status: 400 },
        )
      }

      const tokenHash = createHash('sha256')
        .update(parsed.data.token)
        .digest('hex')

      let client: PoolClient | null = null

      try {
        const invitation = await runWithAuthLookup(() =>
          pool.query(
            `SELECT i.id, i.tenant_id, i.employee_id, i.email, i.role,
                    t.name AS company_name, t.slug AS workspace_slug
             FROM tenant_invites i
             JOIN tenants t ON t.id = i.tenant_id
             WHERE i.token_hash = $1
               AND i.status = 'Pending'
               AND i.expires_at > NOW()
             LIMIT 1`,
            [tokenHash],
          ),
        )

        if (!invitation.rowCount) {
          return NextResponse.json(
            { message: 'Invitation link is invalid or expired' },
            { status: 400 },
          )
        }

        const invite = invitation.rows[0]
        const tenantId = Number(invite.tenant_id)

        if (!Number.isSafeInteger(tenantId) || tenantId <= 0) {
          return NextResponse.json(
            { message: 'Invitation link is invalid or expired' },
            { status: 400 },
          )
        }

        const existing = await runWithAuthLookup(() =>
          pool.query(
            'SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
            [invite.email],
          ),
        )

        if (existing.rowCount) {
          return NextResponse.json(
            { message: 'This email already has an account. Please sign in instead.' },
            { status: 409 },
          )
        }

        const passwordHash = await createPasswordHash(parsed.data.password)

        client = await pool.connect()
        await client.query('BEGIN')

        await client.query(
          `SELECT
             set_config('app.tenant_id', $1, true),
             set_config('app.auth_lookup', 'false', true),
             set_config('app.tenant_create', 'false', true)`,
          [String(tenantId)],
        )

        // Use the same tenant lock as invite creation and role changes.
        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [tenantId, 20261123],
        )

        const locked = await client.query(
          `SELECT id, email, role, employee_id
           FROM tenant_invites
           WHERE id = $1
             AND tenant_id = $2
             AND token_hash = $3
             AND status = 'Pending'
             AND expires_at > NOW()
           FOR UPDATE`,
          [invite.id, tenantId, tokenHash],
        )

        if (!locked.rowCount) {
          await client.query('ROLLBACK')

          return NextResponse.json(
            { message: 'Invitation was already used or has expired' },
            { status: 409 },
          )
        }

        const lockedInvite = locked.rows[0]

        if (
          !(o.inviteRoles as readonly string[]).includes(lockedInvite.role)
        ) {
          const customRole = await client.query(
            `SELECT 1
             FROM workspace_custom_roles
             WHERE tenant_id = $1
               AND name = $2
               AND is_active = TRUE`,
            [tenantId, lockedInvite.role],
          )

          if (!customRole.rowCount) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              { message: 'This invitation role is no longer active. Ask the workspace Admin for a new invitation.' },
              { status: 409 },
            )
          }
        }

        // Recheck the account inside the acceptance transaction.
        const accountCheck = await runWithAuthLookup(() =>
          pool.query(
            'SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
            [lockedInvite.email],
          ),
        )

        if (accountCheck.rowCount) {
          await client.query('ROLLBACK')

          return NextResponse.json(
            { message: 'This email already has an account. Please sign in instead.' },
            { status: 409 },
          )
        }

        let employeeId: number | null = null

        if (requiresEmployeeProfile(lockedInvite.role as WorkspaceRole)) {
          if (lockedInvite.employee_id === null) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              {
                message: 'This invitation has no linked employee profile. Ask the workspace Admin to create an employee profile and send a new invitation.',
              },
              { status: 409 },
            )
          }

          const employee = await client.query(
            `SELECT e.id
             FROM employees e
             WHERE e.id = $1
               AND e.tenant_id = $2
               AND NOT EXISTS (
                 SELECT 1
                 FROM users u
                 WHERE u.employee_id = e.id
               )
             FOR UPDATE`,
            [lockedInvite.employee_id, tenantId],
          )

          if (!employee.rowCount) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              {
                message: 'The linked employee profile is no longer available. Ask an administrator to send a new invitation.',
              },
              { status: 409 },
            )
          }

          employeeId = Number(employee.rows[0].id)

          await client.query(
            `UPDATE employees
             SET name = $1
             WHERE id = $2
               AND tenant_id = $3`,
            [parsed.data.name, employeeId, tenantId],
          )
        }

        const created = await client.query(
          `INSERT INTO users
           (tenant_id, employee_id, name, email, password_hash, role, status)
           VALUES ($1, $2, $3, LOWER($4), $5, $6, 'Active')
           RETURNING id`,
          [
            tenantId,
            employeeId,
            parsed.data.name,
            lockedInvite.email,
            passwordHash,
            lockedInvite.role,
          ],
        )

        const userId = Number(created.rows[0].id)

        const accepted = await client.query(
          `UPDATE tenant_invites
           SET status = 'Accepted',
               accepted_at = NOW(),
               token_hash = NULL
           WHERE id = $1
             AND tenant_id = $2
             AND status = 'Pending'
           RETURNING id`,
          [lockedInvite.id, tenantId],
        )

        if (!accepted.rowCount) {
          await client.query('ROLLBACK')

          return NextResponse.json(
            { message: 'Invitation was already used or has expired' },
            { status: 409 },
          )
        }

        await writeAuditEvent(client, {
          tenantId,
          actorId: userId,
          action: 'user.invite_accepted',
          entityType: 'user',
          entityId: userId,
          metadata: {
            email: lockedInvite.email,
            role: lockedInvite.role,
          },
        })

        await client.query('COMMIT')

        return NextResponse.json({
          success: true,
          message: 'Invitation accepted. You can now sign in.',
          workspaceSlug: invite.workspace_slug,
        })
      } catch (error) {
        unstable_rethrow(error)

        if (client) {
          await client.query('ROLLBACK').catch(() => undefined)
        }

        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === '23505'
        ) {
          return NextResponse.json(
            { message: 'This email already has an account' },
            { status: 409 },
          )
        }

        console.error('Invite acceptance error:', error)

        return NextResponse.json(
          { message: 'Unable to accept invitation' },
          { status: 500 },
        )
      } finally {
        client?.release()
      }
    })
  })
}
