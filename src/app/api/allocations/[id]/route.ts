
import { withRequestTenant, getAuthUser, hasSameOrigin } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { pool } from '@/lib/db'
import { canAccessProject } from '@/lib/project-access'
import { writeAuditEvent } from '@/lib/audit'
import type { PoolClient } from 'pg'
import {
  acquireEmployeeMutex,
  getCapacitySnapshots,
  mondayOfDate,
  projectDateWarnings,
} from '@/lib/capacity'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const allocationSchema = z.object({
  employee_id: z.number().int().positive(),
  project_id: z.number().int().positive(),
  allocation_hours: z.number().positive().max(40),
  week_start: z.string().date(),
}).strict()

type RouteContext = { params: Promise<{ id: string }> }

function parseAllocationId(value: string): number | null {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

async function acquireEmployeeLocks(tenantId: number, employeeIds: number[]) {
  const releases: Array<() => void> = []

  for (const employeeId of [...new Set(employeeIds)].sort((a, b) => a - b)) {
    releases.push(await acquireEmployeeMutex(tenantId, employeeId))
  }

  return () => releases.reverse().forEach((release) => release())
}

async function canAccessProjectInTransaction(
  client: PoolClient,
  user: NonNullable<Awaited<ReturnType<typeof getAuthUser>>>,
  projectId: number,
): Promise<boolean> {
  const result = await client.query(
    `SELECT id
     FROM projects
     WHERE id = $1
       AND tenant_id = $2
       AND (
         $3::boolean = false
         OR EXISTS (
           SELECT 1
           FROM project_managers pm
           WHERE pm.project_id = projects.id
             AND pm.tenant_id = projects.tenant_id
             AND pm.user_id = $4
         )
       )
     LIMIT 1`,
    [projectId, user.tenantId, user.role === 'Project Manager', user.id],
  )

  return result.rowCount === 1
}

export async function PUT(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'allocations.manage')
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    }

    const allocationId = parseAllocationId((await params).id)
    if (!allocationId) {
      return NextResponse.json({ message: 'Invalid allocation ID' }, { status: 400 })
    }

    let body: unknown
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
    }

    const validation = allocationSchema.safeParse(body)
    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid allocation data',
          errors: validation.error.flatten(),
        },
        { status: 400 },
      )
    }

    const { employee_id, project_id, allocation_hours, week_start } = validation.data

    if (!(await canAccessProject(user, project_id))) {
      return NextResponse.json({ message: 'Project not found' }, { status: 404 })
    }

    if (
      (user.role === 'Team Member' || user.role === 'QA Engineer') &&
      employee_id !== user.employeeId
    ) {
      return NextResponse.json(
        { message: 'You can only allocate your own employee profile' },
        { status: 403 },
      )
    }

    if (mondayOfDate(week_start) !== week_start) {
      return NextResponse.json(
        { success: false, message: 'week_start must be a Monday' },
        { status: 400 },
      )
    }

    let client: PoolClient | undefined
    let releaseEmployeeLocks: (() => void) | undefined

    try {
      const owner = await pool.query(
        `SELECT employee_id, project_id
         FROM allocations
         WHERE id = $1 AND tenant_id = $2`,
        [allocationId, user.tenantId],
      )

      if (!owner.rowCount) {
        return NextResponse.json({ message: 'Allocation not found' }, { status: 404 })
      }

      if (!(await canAccessProject(user, Number(owner.rows[0].project_id)))) {
        return NextResponse.json({ message: 'Allocation not found' }, { status: 404 })
      }

      const previousEmployeeId = Number(owner.rows[0].employee_id)
      const previousProjectId = Number(owner.rows[0].project_id)

      releaseEmployeeLocks = await acquireEmployeeLocks(
        user.tenantId,
        [previousEmployeeId, employee_id],
      )

      client = await pool.connect()
      await client.query('BEGIN')

      const employeeIds = [...new Set([previousEmployeeId, employee_id])].sort(
        (a, b) => a - b,
      )

      const lockedEmployees = await client.query(
        `SELECT id, weekly_capacity
         FROM employees
         WHERE tenant_id = $1
           AND id = ANY($2::integer[])
         ORDER BY id
         FOR UPDATE`,
        [user.tenantId, employeeIds],
      )

      if ((lockedEmployees.rowCount ?? 0) !== employeeIds.length) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          { message: 'Employee not found in this workspace' },
          { status: 404 },
        )
      }

      const allocation = await client.query(
        `SELECT id, employee_id, project_id
         FROM allocations
         WHERE id = $1 AND tenant_id = $2
         FOR UPDATE`,
        [allocationId, user.tenantId],
      )

      if (!allocation.rowCount) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Allocation not found' }, { status: 404 })
      }

      const currentEmployeeId = Number(allocation.rows[0].employee_id)
      const currentProjectId = Number(allocation.rows[0].project_id)

      if (
        currentEmployeeId !== previousEmployeeId ||
        currentProjectId !== previousProjectId
      ) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          {
            message: 'This allocation changed while you were editing it. Refresh and try again.',
          },
          { status: 409 },
        )
      }

      if (!(await canAccessProjectInTransaction(client, user, currentProjectId))) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Allocation not found' }, { status: 404 })
      }

      if (!(await canAccessProjectInTransaction(client, user, project_id))) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Project not found' }, { status: 404 })
      }

      const pastWeek = await client.query(
        `SELECT $1::date < date_trunc('week', CURRENT_DATE)::date AS is_past`,
        [week_start],
      )

      if (pastWeek.rows[0].is_past) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          { message: 'Bookings for past weeks are not allowed' },
          { status: 400 },
        )
      }

      const project = await client.query(
        `SELECT id, start_date, end_date
         FROM projects
         WHERE id = $1 AND tenant_id = $2`,
        [project_id, user.tenantId],
      )

      if (!project.rowCount) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Project not found' }, { status: 404 })
      }

      const bookingEnd = (() => {
        const date = new Date(`${week_start}T00:00:00.000Z`)
        date.setUTCDate(date.getUTCDate() + 6)
        return date.toISOString().slice(0, 10)
      })()

      const warnings = projectDateWarnings(
        project.rows[0].start_date,
        project.rows[0].end_date,
        week_start,
        bookingEnd,
      )

      const employee = lockedEmployees.rows.find(
        (row) => Number(row.id) === employee_id,
      )

      if (!employee) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Employee not found' }, { status: 404 })
      }

      const booked = await client.query(
        `SELECT COALESCE(SUM(allocation_hours), 0) AS total
         FROM allocations
         WHERE employee_id = $1
           AND week_start = $2
           AND tenant_id = $3
           AND id <> $4`,
        [employee_id, week_start, user.tenantId, allocationId],
      )

      const alreadyBooked = Number(booked.rows[0].total)
      const weeklyCapacity = Number(employee.weekly_capacity)

      const snapshot = (
        await getCapacitySnapshots(client, user.tenantId, [week_start], [employee_id])
      )[0]

      const deduction = snapshot?.leave_holiday_deduction ?? 0
      const effectiveCapacity = snapshot?.effective_capacity ?? weeklyCapacity
      const availableHours = Math.max(0, effectiveCapacity - alreadyBooked)

      if (allocation_hours > availableHours) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          {
            success: false,
            message: 'Allocation exceeds available capacity after leave and holiday deductions',
            employee_id,
            employee_name: snapshot?.employee_name ?? null,
            project_id,
            week_start,
            weekly_capacity: weeklyCapacity,
            approved_leave_and_holiday_deduction: deduction,
            effective_capacity: effectiveCapacity,
            already_booked: alreadyBooked,
            current_hours: alreadyBooked,
            requested_hours: allocation_hours,
            available_hours: availableHours,
          },
          { status: 409 },
        )
      }

      const result = await client.query(
        `UPDATE allocations
         SET employee_id = $1,
             project_id = $2,
             allocation_hours = $3,
             week_start = $4
         WHERE id = $5 AND tenant_id = $6
         RETURNING id, tenant_id, employee_id, project_id, allocation_hours,
                   TO_CHAR(week_start, 'YYYY-MM-DD') AS week_start, created_at`,
        [employee_id, project_id, allocation_hours, week_start, allocationId, user.tenantId],
      )

      await writeAuditEvent(client, {
        tenantId: user.tenantId,
        actorId: user.id,
        action: 'allocation.updated',
        entityType: 'allocation',
        entityId: allocationId,
        metadata: { employee_id, project_id, allocation_hours, week_start },
      })

      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        warnings,
        message: 'Allocation updated successfully',
        allocation: result.rows[0],
        capacity: {
          weekly_capacity: weeklyCapacity,
          deduction,
          effective_capacity: effectiveCapacity,
          already_booked: alreadyBooked,
          available_hours: availableHours,
        },
      })
    } catch (error) {
      unstable_rethrow(error)

      if (client) {
        await client.query('ROLLBACK').catch(() => undefined)
      }

      console.error('Allocation PUT error:', error)
      return NextResponse.json(
        { success: false, message: 'Failed to update allocation' },
        { status: 500 },
      )
    } finally {
      client?.release()
      releaseEmployeeLocks?.()
    }
  })
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'allocations.manage')
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    }

    const allocationId = parseAllocationId((await params).id)
    if (!allocationId) {
      return NextResponse.json(
        { success: false, message: 'Invalid allocation ID' },
        { status: 400 },
      )
    }

    let client: PoolClient | undefined
    let releaseEmployeeLocks: (() => void) | undefined

    try {
      const owner = await pool.query(
        `SELECT employee_id, project_id
         FROM allocations
         WHERE id = $1 AND tenant_id = $2`,
        [allocationId, user.tenantId],
      )

      if (!owner.rowCount) {
        return NextResponse.json({ message: 'Allocation not found' }, { status: 404 })
      }

      if (!(await canAccessProject(user, Number(owner.rows[0].project_id)))) {
        return NextResponse.json({ message: 'Allocation not found' }, { status: 404 })
      }

      const employeeId = Number(owner.rows[0].employee_id)
      const projectId = Number(owner.rows[0].project_id)

      releaseEmployeeLocks = await acquireEmployeeLocks(user.tenantId, [employeeId])

      client = await pool.connect()
      await client.query('BEGIN')

      const employee = await client.query(
        `SELECT id
         FROM employees
         WHERE id = $1 AND tenant_id = $2
         FOR UPDATE`,
        [employeeId, user.tenantId],
      )

      if (!employee.rowCount) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Employee not found' }, { status: 404 })
      }

      const current = await client.query(
        `SELECT id, employee_id, project_id
         FROM allocations
         WHERE id = $1 AND tenant_id = $2
         FOR UPDATE`,
        [allocationId, user.tenantId],
      )

      if (!current.rowCount) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Allocation not found' }, { status: 404 })
      }

      if (
        Number(current.rows[0].employee_id) !== employeeId ||
        Number(current.rows[0].project_id) !== projectId
      ) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          { message: 'This allocation changed. Refresh and try again.' },
          { status: 409 },
        )
      }

      if (!(await canAccessProjectInTransaction(client, user, projectId))) {
        await client.query('ROLLBACK')
        return NextResponse.json({ message: 'Allocation not found' }, { status: 404 })
      }

      const result = await client.query(
        `DELETE FROM allocations
         WHERE id = $1 AND tenant_id = $2
         RETURNING id, tenant_id, employee_id, project_id, allocation_hours,
                   TO_CHAR(week_start, 'YYYY-MM-DD') AS week_start`,
        [allocationId, user.tenantId],
      )

      await writeAuditEvent(client, {
        tenantId: user.tenantId,
        actorId: user.id,
        action: 'allocation.deleted',
        entityType: 'allocation',
        entityId: allocationId,
        metadata: { employee_id: employeeId, project_id: projectId },
      })

      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        message: 'Allocation deleted successfully',
        allocation: result.rows[0],
      })
    } catch (error) {
      unstable_rethrow(error)

      if (client) {
        await client.query('ROLLBACK').catch(() => undefined)
      }

      console.error('Allocation DELETE error:', error)
      return NextResponse.json(
        { success: false, message: 'Failed to delete allocation' },
        { status: 500 },
      )
    } finally {
      client?.release()
      releaseEmployeeLocks?.()
    }
  })
}
