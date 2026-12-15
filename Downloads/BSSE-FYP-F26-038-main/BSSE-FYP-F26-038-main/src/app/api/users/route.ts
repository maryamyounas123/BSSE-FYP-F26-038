
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createPasswordHash, getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithAuthLookup, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { sendWorkspaceInviteEmail } from '@/lib/mail'
import { onboardingOptions as o } from '@/lib/onboarding-options'
import { requiresEmployeeProfile, type WorkspaceRole } from '@/lib/roles'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const createUserSchema = z.object({
  name: z.string().trim().min(1).max(120),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(128),
  role: z.string().trim().min(2).max(60),
  employee_id: z.number().int().positive().nullable().optional(),
}).strict()

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { message },
    {
      status,
      headers: { 'Cache-Control': 'no-store' },
    },
  )
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'users.view')
    if (apiAuthorizationError) return apiAuthorizationError

    try {
      const user = await getAuthUser(request)
      if (!user) return jsonError('Authentication required', 401)

      return await runWithTenantDbContext(user.tenantId, async () => {
        const result = await pool.query(
          `SELECT u.id, u.name, u.email, u.role, u.status,
                  u.employee_id, e.name AS employee_name
           FROM users u
           LEFT JOIN employees e
             ON e.id = u.employee_id
            AND e.tenant_id = u.tenant_id
           WHERE u.tenant_id = $1
           ORDER BY u.name`,
          [user.tenantId],
        )

        return NextResponse.json(
          { success: true, users: result.rows },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Users GET error:', error)
      return jsonError('Failed to load user accounts', 500)
    }
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const authorizationError = await authorizeApiRequest(request, 'users.manage')
    if (authorizationError) return authorizationError

    if (!hasSameOrigin(request)) {
      return jsonError('Invalid request origin', 403)
    }

    const user = await getAuthUser(request)
    if (!user) return jsonError('Authentication required', 401)

    return runWithTenantDbContext(user.tenantId, async () => {
      let body: unknown

      try {
        body = await request.json()
      } catch {
        return jsonError('Invalid JSON body', 400)
      }

      const parsed = createUserSchema.safeParse(body)

      if (!parsed.success) {
        return jsonError(
          'Enter valid name, email, role, and at least 12-character password.',
          400,
        )
      }

      const name = parsed.data.name
      const email = parsed.data.email.toLowerCase()
      const role = parsed.data.role
      const employeeId = parsed.data.employee_id ?? null

      if (!(o.inviteRoles as readonly string[]).includes(role)) {
        const customRole = await pool.query(
          `SELECT 1
           FROM workspace_custom_roles
           WHERE tenant_id = $1
             AND name = $2
             AND is_active = TRUE`,
          [user.tenantId, role],
        )

        if (!customRole.rowCount) {
          return jsonError('Select a built-in or active custom workspace role.', 400)
        }
      }

      // Only Admin can assign workspace roles other than Team Member.
      if (user.role !== 'Admin' && role !== 'Team Member') {
        return jsonError(
          'Only an Admin can assign this workspace role.',
          403,
        )
      }

      if (!requiresEmployeeProfile(role as WorkspaceRole) && employeeId !== null) {
        return jsonError(
          'This workspace role cannot be linked to an employee profile.',
          400,
        )
      }

      if (requiresEmployeeProfile(role as WorkspaceRole) && employeeId === null) {
        return jsonError(
          'Select an employee profile in People first, then link it here.',
          400,
        )
      }

      const existing = await runWithAuthLookup(() =>
        pool.query(
          'SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1',
          [email],
        ),
      )

      if (existing.rowCount) {
        return jsonError('This email already has an account', 409)
      }

      const passwordHash = await createPasswordHash(parsed.data.password)
      const client = await pool.connect()

      try {
        await client.query('BEGIN')

        // Serialize account creation with role changes and employee linking.
        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [user.tenantId, 20261123],
        )

        if (employeeId !== null) {
          const empCheck = await client.query(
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
             FOR UPDATE`,
            [employeeId, user.tenantId],
          )

          if (!empCheck.rowCount) {
            await client.query('ROLLBACK')
            return jsonError(
              'Employee profile is already linked or unavailable in this workspace.',
              409,
            )
          }
        }

        const inserted = await client.query(
          `INSERT INTO users
           (tenant_id, employee_id, name, email, password_hash, role, status)
           VALUES ($1, $2, $3, LOWER($4), $5, $6, 'Active')
           RETURNING id, name, email, role, status, employee_id`,
          [user.tenantId, employeeId, name, email, passwordHash, role],
        )

        const createdUser = inserted.rows[0]

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'user.created',
          entityType: 'user',
          entityId: createdUser.id,
          metadata: { email, role, employeeId },
        })

        await client.query('COMMIT')

        const loginUrl = `${new URL(request.url).origin}/login?email=${encodeURIComponent(email)}`
        let emailSent = false

        try {
          emailSent = await sendWorkspaceInviteEmail(
            email,
            loginUrl,
            user.tenantName,
            role,
            name,
          )
        } catch (mailErr) {
          console.error('Account email send failed:', mailErr)
        }

        return NextResponse.json(
          {
            success: true,
            user: createdUser,
            loginUrl,
            emailSent,
            message: emailSent
              ? `Account created and login email sent to ${email}.`
              : 'Account created, but email failed. Check SMTP configuration.',
          },
          { status: 201 },
        )
      } catch (error) {
        unstable_rethrow(error)
        await client.query('ROLLBACK').catch(() => undefined)

        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === '23505'
        ) {
          return jsonError(
            'This email or employee profile is already linked to an account.',
            409,
          )
        }

        console.error('Users POST error:', error)
        return jsonError('Failed to create user account', 500)
      } finally {
        client.release()
      }
    })
  })
}
