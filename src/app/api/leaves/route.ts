
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { isManager, getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { getAssignedEmployeeIds } from '@/lib/project-access'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { hasPermission } from '@/lib/permissions'

const leaveSchema = z.object({
  type: z.enum(['Annual', 'Sick', 'Casual']),
  start_date: z.string().date(),
  end_date: z.string().date(),
  duration: z.enum(['Full day', 'Half day']),
  reason: z.string().trim().max(300),
}).strict()

function containsWorkingDay(startDate: string, endDate: string): boolean {
  const date = new Date(`${startDate}T00:00:00.000Z`)
  const end = new Date(`${endDate}T00:00:00.000Z`)

  while (date <= end) {
    const weekday = date.getUTCDay()

    if (weekday !== 0 && weekday !== 6) return true

    date.setUTCDate(date.getUTCDate() + 1)
  }

  return false
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'leave.view',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    try {
      const user = await getAuthUser(request)

      if (!user) {
        return NextResponse.json(
          { message: 'Authentication required' },
          { status: 401 },
        )
      }

      if (!isManager(user.role) && user.employeeId === null) {
        return NextResponse.json(
          { message: 'Employee profile is not linked to this account' },
          { status: 403 },
        )
      }

      return await runWithTenantDbContext(user.tenantId, async () => {
        const canViewAllLeave =
          isManager(user.role) ||
          await hasPermission(user, 'leave.approve')

        const assignedEmployeeIds =
          user.role === 'Project Manager'
            ? await getAssignedEmployeeIds(user)
            : null

        const values: (number | number[] | null)[] = canViewAllLeave
          ? [user.tenantId, assignedEmployeeIds]
          : [user.tenantId, user.employeeId!]

        const employeeFilter = canViewAllLeave
          ? 'AND ($2::integer[] IS NULL OR l.employee_id = ANY($2::integer[]))'
          : 'AND l.employee_id = $2'

        const result = await pool.query(
          `
          SELECT
            l.id,
            l.tenant_id,
            l.employee_id,
            l.type,
            l.reason,
            l.status,
            TO_CHAR(l.start_date, 'YYYY-MM-DD') AS start_date,
            TO_CHAR(l.end_date, 'YYYY-MM-DD') AS end_date,
            l.hours_per_day,
            l.created_at,
            e.name AS employee_name,
            e.role AS employee_role,
            e.department,
            e.weekly_capacity
          FROM leaves l
          JOIN employees e
            ON e.id = l.employee_id
            AND e.tenant_id = l.tenant_id
          WHERE l.tenant_id = $1
            ${employeeFilter}
          ORDER BY l.start_date DESC, l.id DESC
          `,
          values,
        )

        return NextResponse.json({
          success: true,
          count: result.rows.length,
          leaves: result.rows,
        })
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Leaves GET error:', error)

      return NextResponse.json(
        { message: 'Failed to fetch leave requests' },
        { status: 500 },
      )
    }
  })
}

export async function POST(request: NextRequest) {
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
        {
          message: 'Only employees with a linked profile can submit leave requests',
        },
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

    const validation = leaveSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        {
          message: 'Invalid leave data',
          errors: validation.error.flatten(),
        },
        { status: 400 },
      )
    }

    const { type, start_date, end_date, duration, reason } = validation.data

    if (end_date < start_date) {
      return NextResponse.json(
        { message: 'End date cannot be before start date' },
        { status: 400 },
      )
    }

    if (!containsWorkingDay(start_date, end_date)) {
      return NextResponse.json(
        { message: 'Leave must include at least one working day' },
        { status: 400 },
      )
    }

    try {
      return await runWithTenantDbContext(user.tenantId, async () => {
        const client = await pool.connect()

        try {
          await client.query('BEGIN')

          const employeeResult = await client.query(
            `SELECT weekly_capacity
             FROM employees
             WHERE id = $1
               AND tenant_id = $2
             FOR UPDATE`,
            [user.employeeId, user.tenantId],
          )

          if (employeeResult.rowCount === 0) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              { message: 'Employee profile not found' },
              { status: 403 },
            )
          }

          const overlap = await client.query(
            `SELECT id
             FROM leaves
             WHERE tenant_id = $1
               AND employee_id = $2
               AND status IN ('pending', 'approved')
               AND start_date <= $4::date
               AND end_date >= $3::date
             LIMIT 1`,
            [user.tenantId, user.employeeId, start_date, end_date],
          )

          if (overlap.rowCount) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              {
                message: 'The dates overlap an existing pending or approved leave request',
              },
              { status: 409 },
            )
          }

          const managers = await client.query(
            `SELECT id
             FROM users
             WHERE tenant_id = $1
               AND status = 'Active'
               AND role IN ('Admin', 'Portfolio Manager', 'Project Manager')`,
            [user.tenantId],
          )

          if (managers.rowCount === 0) {
            await client.query('ROLLBACK')

            return NextResponse.json(
              {
                message: 'No active manager is available to receive this request',
              },
              { status: 409 },
            )
          }

          const hoursPerDay =
            Number(employeeResult.rows[0].weekly_capacity) / 5 *
            (duration === 'Half day' ? 0.5 : 1)

          const leaveResult = await client.query(
            `INSERT INTO leaves
               (tenant_id, employee_id, type, reason, status, start_date, end_date, hours_per_day)
             VALUES ($1, $2, $3, $4, 'pending', $5, $6, $7)
             RETURNING id, employee_id,
                       TO_CHAR(start_date, 'YYYY-MM-DD') AS start_date,
                       TO_CHAR(end_date, 'YYYY-MM-DD') AS end_date,
                       status, type`,
            [
              user.tenantId,
              user.employeeId,
              type,
              reason || null,
              start_date,
              end_date,
              hoursPerDay,
            ],
          )

          const leave = leaveResult.rows[0]
          const message = `${user.name} submitted a ${type.toLowerCase()} leave request`

          for (const manager of managers.rows) {
            await client.query(
              `INSERT INTO notifications
                 (tenant_id, recipient_id, type, message, related_leave_id)
               VALUES ($1, $2, 'leave_requested', $3, $4)`,
              [user.tenantId, manager.id, message, leave.id],
            )
          }

          await writeAuditEvent(client, {
            tenantId: user.tenantId,
            actorId: user.id,
            action: 'leave.requested',
            entityType: 'leave',
            entityId: leave.id,
            metadata: {
              employee_id: user.employeeId,
              start_date,
              end_date,
              leave_type: type,
            },
          })

          await client.query('COMMIT')

          return NextResponse.json(
            {
              success: true,
              message: 'Leave request submitted',
              leave,
            },
            { status: 201 },
          )
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined)
          throw error
        } finally {
          client.release()
        }
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Leaves POST error:', error)

      return NextResponse.json(
        { message: 'Failed to submit leave request' },
        { status: 500 },
      )
    }
  })
}
