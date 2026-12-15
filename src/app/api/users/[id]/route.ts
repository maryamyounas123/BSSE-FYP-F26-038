
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'
import { WORKSPACE_ROLES, requiresEmployeeProfile } from '@/lib/roles'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

type RouteContext = { params: Promise<{ id: string }> }

const updateSchema = z.object({
  role: z.string().min(2).max(60).optional(),
  status: z.enum(['Active', 'Disabled', 'Inactive']).optional(),
  employee_id: z.number().int().positive().nullable().optional(),
}).strict().refine(
  (value) => value.role !== undefined || value.status !== undefined || value.employee_id !== undefined,
  'Provide a role, status or employee profile',
)

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'users.manage')
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

    const targetId = Number((await params).id)
    if (!Number.isSafeInteger(targetId) || targetId <= 0) {
      return NextResponse.json({ message: 'Invalid user ID' }, { status: 400 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
    }

    const parsed = updateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ message: 'Provide a valid role or status', errors: parsed.error.flatten() }, { status: 400 })
    }

    return runWithTenantDbContext(user.tenantId, async () => {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [user.tenantId, 20261123])

        const locked = await client.query(
          `SELECT id, name, email, role, status, employee_id
           FROM users
           WHERE id = $1 AND tenant_id = $2
           FOR UPDATE`,
          [targetId, user.tenantId],
        )

        if (!locked.rowCount) {
          await client.query('ROLLBACK')
          return NextResponse.json({ message: 'User not found' }, { status: 404 })
        }

        const before = locked.rows[0]
        const nextRole = parsed.data.role ?? before.role

        // Only Admin can change a user's workspace role.
        if (parsed.data.role !== undefined && user.role !== 'Admin') {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'Only an Admin can change workspace roles' },
            { status: 403 },
          )
        }

        if (
          parsed.data.role &&
          !WORKSPACE_ROLES.includes(parsed.data.role as (typeof WORKSPACE_ROLES)[number])
        ) {
          const customRole = await client.query(
            `SELECT 1
             FROM workspace_custom_roles
             WHERE tenant_id = $1 AND name = $2 AND is_active = TRUE`,
            [user.tenantId, nextRole],
          )

          if (!customRole.rowCount) {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { message: 'Select a valid built-in or active custom role.' },
              { status: 400 },
            )
          }
        }

        if (user.role !== 'Admin' && (before.role === 'Admin' || nextRole === 'Admin')) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'Only an Admin can manage or assign Admin accounts' },
            { status: 403 },
          )
        }

        const requestedStatus = parsed.data.status ?? before.status
        const nextStatus = requestedStatus === 'Inactive' ? 'Disabled' : requestedStatus

        const removesAdmin =
          before.role === 'Admin' &&
          before.status === 'Active' &&
          (nextRole !== 'Admin' || nextStatus !== 'Active')

        if (removesAdmin) {
          const admins = await client.query(
            `SELECT id
             FROM users
             WHERE tenant_id = $1 AND role = 'Admin' AND status = 'Active'
             FOR UPDATE`,
            [user.tenantId],
          )

          if ((admins.rowCount ?? 0) <= 1) {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { message: 'The workspace must retain at least one active Admin' },
              { status: 409 },
            )
          }
        }

        if (
          before.role === 'Admin' &&
          targetId === user.id &&
          (nextRole !== 'Admin' || nextStatus !== 'Active')
        ) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'You cannot remove your own active Admin access' },
            { status: 400 },
          )
        }

        let employeeId: number | null =
          parsed.data.employee_id !== undefined
            ? parsed.data.employee_id
            : before.employee_id === null
              ? null
              : Number(before.employee_id)

        if (requiresEmployeeProfile(nextRole) && employeeId === null) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'Create an employee profile in People and select it before assigning this workspace role.' },
            { status: 409 },
          )
        }

        if (!requiresEmployeeProfile(nextRole) && employeeId !== null) {
          if (parsed.data.employee_id !== undefined && parsed.data.employee_id !== null) {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { message: 'Managerial workspace roles cannot be linked to employee profiles.' },
              { status: 400 },
            )
          }
          employeeId = null
        }

        if (employeeId !== null) {
          const employee = await client.query(
            `SELECT e.id
             FROM employees e
             WHERE e.id = $1
               AND e.tenant_id = $2
               AND NOT EXISTS (
                 SELECT 1
                 FROM users other
                 WHERE other.employee_id = e.id
                   AND other.tenant_id = e.tenant_id
                   AND other.id <> $3
               )
             FOR UPDATE`,
            [employeeId, user.tenantId, targetId],
          )

          if (!employee.rowCount) {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { message: 'Employee profile is not available in this workspace or is already linked to another account.' },
              { status: 409 },
            )
          }
        }

        const updated = await client.query(
          `UPDATE users
           SET role = $1, status = $2, employee_id = $3
           WHERE id = $4 AND tenant_id = $5
           RETURNING id, name, email, role, status, employee_id`,
          [nextRole, nextStatus, employeeId, targetId, user.tenantId],
        )

        if (nextStatus === 'Disabled' || nextRole !== before.role) {
          await client.query('DELETE FROM auth_sessions WHERE user_id = $1', [targetId])
        }

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'user.updated',
          entityType: 'user',
          entityId: targetId,
          metadata: {
            before: {
              role: before.role,
              status: before.status,
              employee_id: before.employee_id,
            },
            after: {
              role: nextRole,
              status: nextStatus,
              employee_id: employeeId,
            },
          },
        })

        await client.query('COMMIT')
        return NextResponse.json({ success: true, user: updated.rows[0] })
      } catch (error) {
        unstable_rethrow(error)
        await client.query('ROLLBACK').catch(() => undefined)
        console.error('User PATCH error:', error)
        return NextResponse.json({ message: 'Failed to update user' }, { status: 500 })
      } finally {
        client.release()
      }
    })
  })
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'users.manage')
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

    const targetId = Number((await params).id)
    if (!Number.isSafeInteger(targetId) || targetId <= 0) {
      return NextResponse.json({ message: 'Invalid user ID' }, { status: 400 })
    }

    if (targetId === user.id) {
      return NextResponse.json(
        { message: 'You cannot delete your own logged-in account.' },
        { status: 400 },
      )
    }

    return runWithTenantDbContext(user.tenantId, async () => {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query('SELECT pg_advisory_xact_lock($1, $2)', [user.tenantId, 20261123])

        const locked = await client.query(
          `SELECT id, name, email, role, status, employee_id
           FROM users
           WHERE id = $1 AND tenant_id = $2
           FOR UPDATE`,
          [targetId, user.tenantId],
        )

        if (!locked.rowCount) {
          await client.query('ROLLBACK')
          return NextResponse.json({ message: 'User not found' }, { status: 404 })
        }

        const target = locked.rows[0]

        if (user.role !== 'Admin' && target.role === 'Admin') {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { message: 'Only an Admin can delete an Admin account.' },
            { status: 403 },
          )
        }

        if (target.role === 'Admin' && target.status === 'Active') {
          const admins = await client.query(
            `SELECT id
             FROM users
             WHERE tenant_id = $1 AND role = 'Admin' AND status = 'Active'
             FOR UPDATE`,
            [user.tenantId],
          )

          if ((admins.rowCount ?? 0) <= 1) {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { message: 'The workspace must retain at least one active Admin.' },
              { status: 409 },
            )
          }
        }

        await client.query('DELETE FROM auth_sessions WHERE user_id = $1', [targetId])
        await client.query(
          'DELETE FROM users WHERE id = $1 AND tenant_id = $2',
          [targetId, user.tenantId],
        )

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'user.deleted',
          entityType: 'user',
          entityId: targetId,
          metadata: {
            email: target.email,
            role: target.role,
            employee_id: target.employee_id,
          },
        })

        await client.query('COMMIT')
        return NextResponse.json({ success: true })
      } catch (error) {
        unstable_rethrow(error)
        await client.query('ROLLBACK').catch(() => undefined)
        console.error('User DELETE error:', error)
        return NextResponse.json({ message: 'Failed to delete user account' }, { status: 500 })
      } finally {
        client.release()
      }
    })
  })
}
