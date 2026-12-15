import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'

import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, isManager } from '@/lib/auth'
import { pool } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import type { PoolClient } from 'pg'
import {
  getCapacitySnapshots,
  availableForAllocation,
  acquireEmployeeMutex,
  hoursForWeekInDateRange,
  isoDate,
  mondayOfDate,
  projectDateWarnings,
  weeksForDateRange,
} from '@/lib/capacity'
import { z } from 'zod'
import { canAccessProject } from '@/lib/project-access'
import { logApiError } from '@/lib/api-error'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const allocationSchema = z.object({
  employee_id: z.number().int().positive(),
  project_id: z.number().int().positive(),
  allocation_hours: z.number().positive().max(40),
  week_start: z.string().date().optional(),
  start_date: z.string().date().optional(),
  end_date: z.string().date().optional(),
}).strict().superRefine((data, context) => {
  const hasRange = Boolean(data.start_date || data.end_date)
  if ((data.week_start && hasRange) || (!data.week_start && !(data.start_date && data.end_date))) {
    context.addIssue({ code: 'custom', message: 'Provide either week_start or both start_date and end_date' })
  }
  if (data.start_date && data.end_date && data.end_date < data.start_date) {
    context.addIssue({ code: 'custom', message: 'end_date cannot be before start_date' })
  }
})

const weekSchema = z.string().date()

// GET: Fetch allocations
export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'allocations.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

    if (!isManager(user.role) && user.employeeId === null) {
      return NextResponse.json({ message: 'Employee profile is not linked to this account' }, { status: 403 })
    }

    const { searchParams } = new URL(request.url)
    const weekStart = searchParams.get('week_start')
    const rawProjectId = searchParams.get('project_id')
    const projectId = rawProjectId === null ? null : Number(rawProjectId)

    if (rawProjectId !== null && (!Number.isSafeInteger(projectId) || Number(projectId) <= 0)) {
      return NextResponse.json({ success: false, message: 'Invalid project_id' }, { status: 400 })
    }
    if (weekStart && !weekSchema.safeParse(weekStart).success) {
      return NextResponse.json(
        { success: false, message: 'Invalid week_start date' },
        { status: 400 }
      )
    }

    const result = await pool.query(
      `
      SELECT
        a.id,
        a.tenant_id,
        a.employee_id,
        e.name AS employee_name,
        a.project_id,
        p.name AS project_name,
        a.allocation_hours,
        TO_CHAR(a.week_start, 'YYYY-MM-DD') AS week_start,
        e.weekly_capacity,
        COALESCE(booked.total_hours, 0) AS total_booked_hours,
        COALESCE(deduction.deduction, 0) AS leave_holiday_deduction,
        GREATEST(
          e.weekly_capacity - COALESCE(deduction.deduction, 0),
          0
        ) AS effective_capacity,
        GREATEST(
          e.weekly_capacity
          - COALESCE(deduction.deduction, 0)
          - COALESCE(booked.total_hours, 0),
          0
        ) AS available_hours,
        GREATEST(
          COALESCE(booked.total_hours, 0)
          - GREATEST(e.weekly_capacity - COALESCE(deduction.deduction, 0), 0),
          0
        ) AS overallocated_hours,
        CASE
          WHEN GREATEST(e.weekly_capacity - COALESCE(deduction.deduction, 0), 0) > 0
            THEN COALESCE(booked.total_hours, 0) * 100.0
              / GREATEST(e.weekly_capacity - COALESCE(deduction.deduction, 0), 0)
          WHEN COALESCE(booked.total_hours, 0) = 0 THEN 0
          ELSE NULL
        END AS utilization_percentage
      FROM allocations a
      JOIN employees e
        ON e.id = a.employee_id
        AND e.tenant_id = a.tenant_id
      JOIN projects p
        ON p.id = a.project_id
        AND p.tenant_id = a.tenant_id

      LEFT JOIN (
        SELECT
          tenant_id,
          employee_id,
          week_start,
          SUM(allocation_hours) AS total_hours
        FROM allocations
        GROUP BY tenant_id, employee_id, week_start
      ) booked
        ON booked.tenant_id = a.tenant_id
        AND booked.employee_id = a.employee_id
        AND booked.week_start = a.week_start

      LEFT JOIN LATERAL (
        SELECT COALESCE(
          SUM(
            LEAST(
              e.weekly_capacity / 5.0,
            GREATEST(
              COALESCE(l.leave_hours, 0),
              COALESCE(h.holiday_hours, 0)
            ))
          ),
          0
        ) AS deduction
        FROM generate_series(
          a.week_start,
          a.week_start + 6,
          interval '1 day'
        ) AS d(day)
        LEFT JOIN LATERAL (
          SELECT MAX(hours_per_day) AS leave_hours
          FROM leaves
          WHERE tenant_id = a.tenant_id
            AND employee_id = a.employee_id
            AND status = 'approved'
            AND d.day::date BETWEEN start_date AND end_date
        ) l ON TRUE
        LEFT JOIN LATERAL (
          SELECT MAX(hours_per_day) AS holiday_hours
          FROM holidays
          WHERE tenant_id = a.tenant_id
            AND holiday_date = d.day::date
        ) h ON TRUE
        WHERE EXTRACT(ISODOW FROM d.day) BETWEEN 1 AND 5
      ) deduction ON TRUE

      WHERE a.tenant_id = $1
        AND ($2::integer IS NULL OR a.employee_id = $2)
        AND ($3::date IS NULL OR a.week_start = $3::date)
        AND ($4::boolean = false OR EXISTS (SELECT 1 FROM project_managers pm WHERE pm.project_id = a.project_id AND pm.tenant_id = a.tenant_id AND pm.user_id = $5))
        AND ($6::integer IS NULL OR a.project_id = $6)
      ORDER BY a.week_start, e.name;
      `,
      [user.tenantId, isManager(user.role) ? null : user.employeeId, weekStart, user.role === 'Project Manager', user.id, projectId]
    )

    return NextResponse.json({
      success: true,
      count: result.rows.length,
      allocations: result.rows,
    })
  } catch (error) {
    unstable_rethrow(error)
    logApiError('Allocations GET error:', error)

    return NextResponse.json(
      { success: false, message: 'Failed to fetch allocations' },
      { status: 500 }
    )
  }

  })
}

// POST: Create or update an allocation
export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'allocations.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }

  let client: PoolClient | undefined
  let releaseEmployeeMutex: (() => void) | undefined

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { success: false, message: 'Invalid JSON body' },
        { status: 400 }
      )
    }

    const validation = allocationSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid allocation data',
          errors: validation.error.flatten(),
        },
        { status: 400 }
      )
    }

    const { employee_id, project_id, allocation_hours, week_start, start_date, end_date } = validation.data
    if (!(await canAccessProject(user, project_id))) {
      return NextResponse.json({ success: false, message: 'Project not found' }, { status: 404 })
    }
    if ((user.role === 'Team Member' || user.role === 'QA Engineer') && employee_id !== user.employeeId) {
      return NextResponse.json({ success: false, message: 'You can only allocate your own employee profile' }, { status: 403 })
    }
    const weekStarts = start_date && end_date
      ? weeksForDateRange(start_date, end_date)
      : week_start
        ? [week_start]
        : []

    if (weekStarts.length > 52) {
      return NextResponse.json(
        { success: false, message: 'Date ranges may not exceed 52 weeks' },
        { status: 400 }
      )
    }
    if (weekStarts.some((week) => mondayOfDate(week) !== week)) {
      return NextResponse.json(
        { success: false, message: 'week_start must be a Monday' },
        { status: 400 }
      )
    }

    const weeklyHours = new Map(weekStarts.map((week) => [
      week,
      start_date && end_date
        ? hoursForWeekInDateRange(allocation_hours, week, start_date, end_date)
        : allocation_hours,
    ]))
    for (const [week, hours] of weeklyHours) {
      if (hours <= 0) weeklyHours.delete(week)
    }
    if (weeklyHours.size === 0) {
      return NextResponse.json(
        { success: false, message: 'Date range must include at least one weekday' },
        { status: 400 }
      )
    }

    releaseEmployeeMutex = await acquireEmployeeMutex(user.tenantId, employee_id)
    client = await pool.connect()
    await client.query('BEGIN')

    // Reject bookings for previous weeks
    const pastWeeks = await client.query(
      `SELECT bool_or(week_start < date_trunc('week', CURRENT_DATE)::date) AS has_past
       FROM unnest($1::date[]) AS weeks(week_start)`,
      [Array.from(weeklyHours.keys())]
    )
    if (pastWeeks.rows[0].has_past) {
      await client.query('ROLLBACK')

      return NextResponse.json(
        { success: false, message: 'Bookings for past weeks are not allowed' },
        { status: 400 }
      )
    }

    // Lock employee row to prevent concurrent overbooking
    const employee = await client.query(
      `
      SELECT id, weekly_capacity, tenant_id
      FROM employees
      WHERE id = $1 AND tenant_id = $2
      FOR UPDATE
      `,
      [employee_id, user.tenantId]
    )

    if (employee.rowCount === 0) {
      await client.query('ROLLBACK')

      return NextResponse.json(
        { success: false, message: 'Employee not found' },
        { status: 404 }
      )
    }

    const tenantId = user.tenantId
    const weeklyCapacity = Number(employee.rows[0].weekly_capacity)

    // Confirm project belongs to the same tenant
    const project = await client.query(
      `
      SELECT id, start_date, end_date
      FROM projects
      WHERE id = $1 AND tenant_id = $2
        AND ($3::boolean = false OR EXISTS (SELECT 1 FROM project_managers pm WHERE pm.project_id = projects.id AND pm.tenant_id = projects.tenant_id AND pm.user_id = $4))
      `,
      [project_id, tenantId, user.role === 'Project Manager', user.id]
    )

    if (project.rowCount === 0) {
      await client.query('ROLLBACK')

      return NextResponse.json(
        { success: false, message: 'Project not found' },
        { status: 404 }
      )
    }

    const bookingStart = start_date ?? week_start!
    const bookingEnd = end_date ?? (() => { const date = new Date(`${week_start!}T00:00:00.000Z`); date.setUTCDate(date.getUTCDate() + 6); return date.toISOString().slice(0, 10) })()
    const warnings = projectDateWarnings(project.rows[0].start_date, project.rows[0].end_date, bookingStart, bookingEnd)
    const weeksToSave = Array.from(weeklyHours.keys())
    const snapshots = await getCapacitySnapshots(client, tenantId, weeksToSave, [employee_id])
    const snapshotByWeek = new Map(snapshots.map((snapshot) => [snapshot.week_start, snapshot]))
    const existing = await client.query(
      `
      SELECT id, week_start, allocation_hours
      FROM allocations
      WHERE employee_id = $1
        AND project_id = $2
        AND week_start = ANY($3::date[])
        AND tenant_id = $4
      ORDER BY week_start, id
      FOR UPDATE
      `,
      [employee_id, project_id, weeksToSave, tenantId]
    )
    const existingByWeek = new Map<string, Array<{ id: number; hours: number }>>()
    for (const row of existing.rows) {
      const week = isoDate(row.week_start)
      const rows = existingByWeek.get(week) ?? []
      rows.push({ id: Number(row.id), hours: Number(row.allocation_hours) })
      existingByWeek.set(week, rows)
    }

    for (const [week, requestedHours] of weeklyHours) {
      const snapshot = snapshotByWeek.get(week)
      const sameProjectRows = existingByWeek.get(week) ?? []
      const sameProjectHours = sameProjectRows.reduce((sum, row) => sum + row.hours, 0)
      const alreadyBooked = snapshot?.booked_hours ?? 0
      const effectiveCapacity = snapshot?.effective_capacity ?? weeklyCapacity
      const availableHours = availableForAllocation(effectiveCapacity, alreadyBooked, sameProjectHours)

      if (sameProjectRows.length > 1 || requestedHours > availableHours) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          {
            success: false,
            message: sameProjectRows.length > 1
              ? 'Multiple existing allocations require review before this booking can be changed'
              : 'Allocation exceeds available capacity after leave and holiday deductions',
            employee_id,
            employee_name: snapshot?.employee_name ?? null,
            project_id,
            week_start: week,
            weekly_capacity: weeklyCapacity,
            approved_leave_and_holiday_deduction: snapshot?.leave_holiday_deduction ?? 0,
            effective_capacity: effectiveCapacity,
            current_hours: alreadyBooked,
            requested_hours: requestedHours,
            available_hours: availableHours,
          },
          { status: 409 }
        )
      }
    }

    const savedAllocations = []
    let updated = false
    for (const [week, requestedHours] of weeklyHours) {
      const existingRows = existingByWeek.get(week) ?? []
      const result = existingRows.length
        ? await client.query(
            `UPDATE allocations
             SET allocation_hours = $1
             WHERE id = $2 AND tenant_id = $3
             RETURNING id, tenant_id, employee_id, project_id, allocation_hours,
                       TO_CHAR(week_start, 'YYYY-MM-DD') AS week_start, created_at`,
            [requestedHours, existingRows[0].id, tenantId]
          )
        : await client.query(
            `INSERT INTO allocations
               (tenant_id, employee_id, project_id, allocation_hours, week_start)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id, tenant_id, employee_id, project_id, allocation_hours,
                       TO_CHAR(week_start, 'YYYY-MM-DD') AS week_start, created_at`,
            [tenantId, employee_id, project_id, requestedHours, week]
          )
      savedAllocations.push(result.rows[0])
      updated ||= existingRows.length > 0
    }

    await writeAuditEvent(client, {
      tenantId, actorId: user.id, action: updated ? 'allocation.updated' : 'allocation.created',
      entityType: 'allocation', entityId: savedAllocations[0]?.id ?? null,
      metadata: { employee_id, project_id, allocation_hours, weeks: [...weeklyHours.keys()], allocation_ids: savedAllocations.map((row) => row.id) },
    })
    await client.query('COMMIT')

    return NextResponse.json(
      {
        success: true,
        warnings,
        message: updated
          ? 'Allocation updated successfully'
          : 'Allocation created successfully',
        allocation: savedAllocations[0],
        allocations: savedAllocations,
        updated,
        capacity: {
          weekly_capacity: weeklyCapacity,
          weeks: snapshots.map((snapshot) => ({
            week_start: snapshot.week_start,
            deduction: snapshot.leave_holiday_deduction,
            effective_capacity: snapshot.effective_capacity,
            already_booked: snapshot.booked_hours,
            available_hours: snapshot.available_hours,
          })),
        },
      },
      { status: updated ? 200 : 201 }
    )
  } catch (error) {
    unstable_rethrow(error)
    if (client) {
      await client.query('ROLLBACK').catch(() => {})
    }

    logApiError('Allocations POST error:', error)

    return NextResponse.json(
      { success: false, message: 'Failed to save allocation' },
      { status: 500 }
    )
  } finally {
    client?.release()
    releaseEmployeeMutex?.()
  }

  })
}
