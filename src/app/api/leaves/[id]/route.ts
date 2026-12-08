
import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, isManager } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { getAssignedEmployeeIds } from '@/lib/project-access'
import { getCapacityOverloads, isoDate } from '@/lib/capacity'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const updateSchema = z.object({
  status: z.enum(['approved', 'rejected']),
}).strict()

type RouteContext = {
  params: Promise<{ id: string }>
}

function parseLeaveId(value: string): number | null {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'leave.approve',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json(
        { message: 'Invalid request origin' },
        { status: 403 },
      )
    }

    const user = await getAuthUser(request)

    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 },
      )
    }

    const leaveId = parseLeaveId((await params).id)

    if (!leaveId) {
      return NextResponse.json(
        { message: 'Invalid leave ID' },
        { status: 400 },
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

    const validation = updateSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        {
          message: 'Only an approved or rejected status can be set',
          errors: validation.error.flatten(),
        },
        { status: 400 },
      )
    }

    try {
      return await runWithTenantDbContext(user.tenantId, async () => {
        const assignedEmployeeIds = await getAssignedEmployeeIds(user)
        const client = await pool.connect()

        try {
          await client.query('BEGIN')

          const leaveResult = await client.query(
            `SELECT id, employee_id, status, type,
                    TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
                    TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date
             FROM leaves
             WHERE id = $1
               AND tenant_id = $2
               AND ($3::integer[] IS NULL OR employee_id = ANY($3::integer[]))
             FOR UPDATE`,
            [leaveId, user.tenantId, assignedEmployeeIds],
          )

          if (leaveResult.rowCount === 0) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              { message: 'Leave request not found' },
              { status: 404 },
            )
          }

          const leave = leaveResult.rows[0]

          if (leave.status !== 'pending') {
            await client.query('ROLLBACK')

            return NextResponse.json(
              { message: 'Only pending leave requests can be decided' },
              { status: 409 },
            )
          }

          const employeeLock = await client.query(
            `SELECT id
             FROM employees
             WHERE id = $1
               AND tenant_id = $2
             FOR UPDATE`,
            [leave.employee_id, user.tenantId],
          )

          if (employeeLock.rowCount === 0) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              { message: 'Employee not found for this leave request' },
              { status: 404 },
            )
          }

          const recipient = await client.query(
            `SELECT id
             FROM users
             WHERE tenant_id = $1
               AND employee_id = $2
               AND role IN (
                 'Team Member',
                 'HR & Operations Manager',
                 'Finance Manager',
                 'QA Engineer'
               )
               AND status = 'Active'`,
            [user.tenantId, leave.employee_id],
          )

          // A decision must not fail just because the employee's linked
          // login has been deactivated. Notification delivery is optional.
          const recipientId = recipient.rows[0]?.id
            ? Number(recipient.rows[0].id)
            : null

          const updated = await client.query(
            `UPDATE leaves
             SET status = $3
             WHERE id = $1
               AND tenant_id = $2
             RETURNING id, employee_id,
                       TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
                       TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
                       status, type`,
            [leaveId, user.tenantId, validation.data.status],
          )

          const isApproved = validation.data.status === 'approved'
          const message =
            `Your ${String(leave.type).toLowerCase()} leave request was ${isApproved ? 'approved' : 'rejected'}`

          if (recipientId !== null) {
            await client.query(
              `INSERT INTO notifications
                 (tenant_id, recipient_id, type, message, related_leave_id)
               VALUES ($1, $2, $3, $4, $5)`,
              [
                user.tenantId,
                recipientId,
                isApproved ? 'leave_approved' : 'leave_rejected',
                message,
                leaveId,
              ],
            )
          }

          let capacityOverloads: Awaited<
            ReturnType<typeof getCapacityOverloads>
          > = []

          if (isApproved) {
            const affectedWeeks = await client.query(
              `SELECT DISTINCT week_start
               FROM allocations
               WHERE tenant_id = $1
                 AND employee_id = $2
                 AND week_start BETWEEN
                   date_trunc('week', $3::date)::date
                   AND date_trunc('week', $4::date)::date
               ORDER BY week_start`,
              [
                user.tenantId,
                leave.employee_id,
                leave.start_date,
                leave.end_date,
              ],
            )

            capacityOverloads = await getCapacityOverloads(
              client,
              user.tenantId,
              affectedWeeks.rows.map((row) => isoDate(row.week_start)),
              [Number(leave.employee_id)],
            )
          }

          await writeAuditEvent(client, {
            tenantId: user.tenantId,
            actorId: user.id,
            action: `leave.${validation.data.status}`,
            entityType: 'leave',
            entityId: leaveId,
            metadata: {
              employee_id: leave.employee_id,
              start_date: leave.start_date,
              end_date: leave.end_date,
              leave_type: leave.type,
            },
          })

          await client.query('COMMIT')

          return NextResponse.json({
            success: true,
            leave: updated.rows[0],
            capacity_overloads: capacityOverloads,
          })
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined)
          throw error
        } finally {
          client.release()
        }
      })
    } catch (error) {
      console.error('PATCH leave error:', error)

      return NextResponse.json(
        { message: 'Failed to update leave request' },
        { status: 500 },
      )
    }
  })
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'leave.request',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json(
        { message: 'Invalid request origin' },
        { status: 403 },
      )
    }

    const user = await getAuthUser(request)

    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 },
      )
    }

    if (user.employeeId === null || isManager(user.role)) {
      return NextResponse.json(
        { message: 'Only employees can withdraw their own pending requests' },
        { status: 403 },
      )
    }

    const leaveId = parseLeaveId((await params).id)

    if (!leaveId) {
      return NextResponse.json(
        { message: 'Invalid leave ID' },
        { status: 400 },
      )
    }

    try {
      return await runWithTenantDbContext(user.tenantId, async () => {
        const client = await pool.connect()

        try {
          await client.query('BEGIN')

          const result = await client.query(
            `DELETE FROM leaves
             WHERE id = $1
               AND tenant_id = $2
               AND employee_id = $3
               AND status = 'pending'
             RETURNING id`,
            [leaveId, user.tenantId, user.employeeId],
          )

          if (result.rowCount === 0) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              {
                message: 'Pending leave request not found for this employee',
              },
              { status: 404 },
            )
          }

          await writeAuditEvent(client, {
            tenantId: user.tenantId,
            actorId: user.id,
            action: 'leave.withdrawn',
            entityType: 'leave',
            entityId: leaveId,
            metadata: {
              employee_id: user.employeeId,
            },
          })

          await client.query('COMMIT')

          return NextResponse.json({
            success: true,
            message: 'Leave request withdrawn',
          })
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined)
          throw error
        } finally {
          client.release()
        }
      })
    } catch (error) {
      console.error('DELETE leave error:', error)

      return NextResponse.json(
        { message: 'Failed to withdraw leave request' },
        { status: 500 },
      )
    }
  })
}
