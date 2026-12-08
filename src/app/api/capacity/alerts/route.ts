
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { getAssignedEmployeeIds } from '@/lib/project-access'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const resolutionSchema = z.object({
  employee_id: z.number().int().positive(),
  week_start: z.string().date(),
  fingerprint: z.string().trim().min(1).max(255),
  resolved: z.boolean(),
}).strict()

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'capacity.view')
    if (apiAuthorizationError) return apiAuthorizationError

    try {
      const user = await getAuthUser(request)
      if (!user) {
        return NextResponse.json(
          { message: 'Authentication required' },
          { status: 401 },
        )
      }

      return await runWithTenantDbContext(user.tenantId, async () => {
        const [assignedEmployeeIds, ruleResult] = await Promise.all([
          getAssignedEmployeeIds(user),
          pool.query(
            `SELECT warning_threshold, critical_threshold, consecutive_weeks, enabled
             FROM overload_rules
             WHERE tenant_id = $1`,
            [user.tenantId],
          ),
        ])

        const result = await pool.query(
          `SELECT fingerprint
           FROM capacity_alert_resolutions
           WHERE tenant_id = $1
             AND ($2::integer[] IS NULL OR employee_id = ANY($2::integer[]))`,
          [user.tenantId, assignedEmployeeIds],
        )

        const rule = ruleResult.rows[0]

        return NextResponse.json({
          success: true,
          resolved: result.rows.map((row) => row.fingerprint),
          rule: rule
            ? {
                warning_threshold: Number(rule.warning_threshold),
                critical_threshold: Number(rule.critical_threshold),
                consecutive_weeks: Number(rule.consecutive_weeks),
                enabled: rule.enabled,
              }
            : {
                warning_threshold: 90,
                critical_threshold: 120,
                consecutive_weeks: 1,
                enabled: true,
              },
        })
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Capacity alert resolutions GET error:', error)
      return NextResponse.json(
        { message: 'Failed to load alert resolutions' },
        { status: 500 },
      )
    }
  })
}

export async function PATCH(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'capacity.manage')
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

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { message: 'Invalid JSON body' },
        { status: 400 },
      )
    }

    const validation = resolutionSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        {
          message: 'Invalid alert resolution',
          errors: validation.error.flatten(),
        },
        { status: 400 },
      )
    }

    const {
      employee_id,
      week_start,
      fingerprint,
      resolved,
    } = validation.data

    if (
      new Date(`${week_start}T00:00:00.000Z`).getUTCDay() !== 1 ||
      !fingerprint.startsWith(`${employee_id}:${week_start}:`)
    ) {
      return NextResponse.json(
        { message: 'Alert fingerprint does not match the employee and week' },
        { status: 400 },
      )
    }

    try {
      return await runWithTenantDbContext(user.tenantId, async () => {
        const assignedEmployeeIds = await getAssignedEmployeeIds(user)

        if (
          assignedEmployeeIds !== null &&
          !assignedEmployeeIds.includes(employee_id)
        ) {
          return NextResponse.json(
            { message: 'Employee not found' },
            { status: 404 },
          )
        }

        const client = await pool.connect()

        try {
          await client.query('BEGIN')

          const employee = await client.query(
            `SELECT id
             FROM employees
             WHERE id = $1
               AND tenant_id = $2`,
            [employee_id, user.tenantId],
          )

          if (employee.rowCount === 0) {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { message: 'Employee not found' },
              { status: 404 },
            )
          }

          let changed = false

          if (resolved) {
            const inserted = await client.query(
              `INSERT INTO capacity_alert_resolutions
                 (tenant_id, employee_id, week_start, fingerprint, resolved_by)
               VALUES ($1, $2, $3, $4, $5)
               ON CONFLICT (tenant_id, fingerprint)
               DO UPDATE SET
                 employee_id = EXCLUDED.employee_id,
                 week_start = EXCLUDED.week_start,
                 resolved_by = EXCLUDED.resolved_by,
                 resolved_at = NOW()`,
              [
                user.tenantId,
                employee_id,
                week_start,
                fingerprint,
                user.id,
              ],
            )

            changed = Boolean(inserted.rowCount)
          } else {
            const deleted = await client.query(
              `DELETE FROM capacity_alert_resolutions
               WHERE tenant_id = $1
                 AND fingerprint = $2
               RETURNING id`,
              [user.tenantId, fingerprint],
            )

            changed = Boolean(deleted.rowCount)
          }

          if (changed) {
            await writeAuditEvent(client, {
              tenantId: user.tenantId,
              actorId: user.id,
              action: resolved
                ? 'capacity_alert.resolved'
                : 'capacity_alert.reopened',
              entityType: 'capacity_alert',
              entityId: fingerprint,
              metadata: {
                employee_id,
                week_start,
              },
            })
          }

          await client.query('COMMIT')

          return NextResponse.json({
            success: true,
            fingerprint,
            resolved,
          })
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined)
          throw error
        } finally {
          client.release()
        }
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Capacity alert resolutions PATCH error:', error)
      return NextResponse.json(
        { message: 'Failed to update alert resolution' },
        { status: 500 },
      )
    }
  })
}
