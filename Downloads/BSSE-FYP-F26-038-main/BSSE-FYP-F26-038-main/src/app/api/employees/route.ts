import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'

import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, isManager } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { getCapacitySnapshots, isoDate, mondayOfDate } from '@/lib/capacity'
import { getAssignedEmployeeIds } from '@/lib/project-access'
import { writeAuditEvent } from '@/lib/audit'
import { hasPermission } from '@/lib/permissions'
import { departmentForJobTitle, isEmployeeJobTitle } from '@/lib/employee-catalog'
import { logApiError } from '@/lib/api-error'
import type { PoolClient } from 'pg'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { employeeSkillsHasExtendedColumns } from '@/lib/schema-probes'

const employeeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  role: z.string().trim().min(1).max(100),
  department: z.string().trim().min(1).max(100).optional(),
  weekly_capacity: z.number().positive().max(168),
  performance_rating: z.number().min(1).max(5).multipleOf(0.5).nullable().optional(),
})

const dateSchema = z.string().date()

// GET: Fetch employees with weekly availability
export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'people.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    return await runWithTenantDbContext(user.tenantId, async () => {
    const canManageAllPeople = isManager(user.role) || await hasPermission(user, 'people.manage')
    if (!canManageAllPeople && user.employeeId === null) {
      return NextResponse.json({ message: 'Employee profile is not linked to this account' }, { status: 403 })
    }
    const { searchParams } = new URL(request.url)
    const requestedWeek = searchParams.get('week_start')
    const requestedWeeks = searchParams.get('week_starts')

    if (
      requestedWeek &&
      (!dateSchema.safeParse(requestedWeek).success || mondayOfDate(requestedWeek) !== requestedWeek)
    ) {
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid week_start date (YYYY-MM-DD)',
        },
        { status: 400 }
      )
    }

    const weekStarts = requestedWeeks
      ? requestedWeeks.split(',').filter(Boolean)
      : requestedWeek
        ? [requestedWeek]
        : []
    if (
      weekStarts.length > 24 ||
      weekStarts.some((week) => !dateSchema.safeParse(week).success || mondayOfDate(week) !== week)
    ) {
      return NextResponse.json(
        { success: false, message: 'week_starts must contain up to 24 Monday dates' },
        { status: 400 }
      )
    }

    const selectedWeeks = weekStarts.length
      ? Array.from(new Set(weekStarts))
      : [
          isoDate((await pool.query(
            `SELECT date_trunc('week', CURRENT_DATE)::date AS week_start`
          )).rows[0].week_start),
        ]
    const assignedEmployeeIds = await getAssignedEmployeeIds(user)
    const hasExtended = await employeeSkillsHasExtendedColumns()
    const skillJsonFields = hasExtended
      ? `'level', es.level,
              'years_experience', es.years_experience,
              'certified', es.certified,
              'projects_done', es.projects_done`
      : `'level', es.level,
              'years_experience', 0,
              'certified', false,
              'projects_done', 0`
    const result = await pool.query(
      `
      SELECT
        e.id,
        e.name,
        e.role,
        e.department,
        e.weekly_capacity,
        e.performance_rating,
        e.tenant_id,
        MAX(u.email) AS account_email,
        MAX(u.role) AS account_role,

        COALESCE(
          json_agg(
            DISTINCT jsonb_build_object(
              'id', s.id,
              'name', s.name,
              ${skillJsonFields}
            )
          ) FILTER (WHERE s.id IS NOT NULL),
          '[]'
        ) AS skills

      FROM employees e

      LEFT JOIN users u
        ON u.employee_id = e.id
       AND u.tenant_id = e.tenant_id

      LEFT JOIN employee_skills es
        ON es.employee_id = e.id
       AND EXISTS (
         SELECT 1
         FROM employees skill_employee
         WHERE skill_employee.id = es.employee_id
           AND skill_employee.tenant_id = e.tenant_id
       )

      LEFT JOIN skills s
        ON s.id = es.skill_id

      WHERE e.tenant_id = $1
        AND ($2::integer[] IS NULL OR e.id = ANY($2::integer[]))
        AND ($3::integer IS NULL OR e.id = $3)

      GROUP BY e.id

      ORDER BY e.name;
      `,
      [user.tenantId, assignedEmployeeIds, canManageAllPeople ? null : user.employeeId]
    )

    const capacitySnapshots = await getCapacitySnapshots(
      pool,
      user.tenantId,
      selectedWeeks,
      canManageAllPeople ? assignedEmployeeIds ?? undefined : [user.employeeId!],
    )
    const snapshotsByEmployee = new Map<number, typeof capacitySnapshots>()
    for (const snapshot of capacitySnapshots) {
      const current = snapshotsByEmployee.get(snapshot.employee_id) ?? []
      current.push(snapshot)
      snapshotsByEmployee.set(snapshot.employee_id, current)
    }
    const selectedWeek =
      requestedWeek && selectedWeeks.includes(requestedWeek)
        ? requestedWeek
        : selectedWeeks[0]
    const employees = result.rows.map((employee) => {
      const employeeSnapshots = snapshotsByEmployee.get(Number(employee.id)) ?? []
      const currentSnapshot = employeeSnapshots.find((snapshot) => snapshot.week_start === selectedWeek)
      return {
        ...employee,
        week_start: selectedWeek,
        booked_hours: currentSnapshot?.booked_hours ?? 0,
        available_hours: currentSnapshot?.available_hours ?? Number(employee.weekly_capacity),
        effective_capacity: currentSnapshot?.effective_capacity ?? Number(employee.weekly_capacity),
        leave_holiday_deduction: currentSnapshot?.leave_holiday_deduction ?? 0,
        overallocated_hours: currentSnapshot?.overallocated_hours ?? 0,
        utilization_percentage: currentSnapshot ? currentSnapshot.utilization_percentage : 0,
        capacity_by_week: employeeSnapshots,
      }
    })

    return NextResponse.json({
      success: true,
      count: employees.length,
      week_start: selectedWeek,
      employees,
    }, { headers: { 'Cache-Control': 'no-store' } })
    })
  } catch (error) {
    unstable_rethrow(error)
    logApiError('Employees GET error:', error)

    return NextResponse.json(
      { success: false, message: 'Failed to fetch employees' },
      { status: 500 }
    )
  }

  })
}

// POST: Create employee
export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'people.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

    return await runWithTenantDbContext(user.tenantId, async () => {
      const body = await request.json()
      const validation = employeeSchema.safeParse(body)

      if (!validation.success) {
        return NextResponse.json(
          {
            success: false,
            message: 'Invalid employee data',
            errors: validation.error.flatten(),
          },
          { status: 400 }
        )
      }

      const { name, role, weekly_capacity, performance_rating } = validation.data
      if (!isEmployeeJobTitle(role)) {
        return NextResponse.json({ success: false, message: 'Select a valid employee job title.' }, { status: 400 })
      }
      const department = departmentForJobTitle(role)
      if (validation.data.department && validation.data.department !== department) {
        return NextResponse.json({ success: false, message: 'Department does not match the selected job title.' }, { status: 400 })
      }
      if (!department) return NextResponse.json({ success: false, message: 'The selected job title has no department mapping.' }, { status: 400 })

      const client: PoolClient = await pool.connect()
      try {
        await client.query('BEGIN')
        const result = await client.query(
        `
        INSERT INTO employees
          (tenant_id, name, role, department, weekly_capacity, performance_rating)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING
          id,
          tenant_id,
          name,
          role,
          department,
          weekly_capacity,
          performance_rating
        `,
        [user.tenantId, name, role, department, weekly_capacity, performance_rating ?? null]
        )
        await writeAuditEvent(client, {
          tenantId: user.tenantId, actorId: user.id, action: 'employee.created',
          entityType: 'employee', entityId: result.rows[0].id,
          metadata: { name, role, department, weekly_capacity, performance_rating: performance_rating ?? null },
        })
        await client.query('COMMIT')

        return NextResponse.json(
          {
            success: true,
            message: 'Employee created successfully',
            employee: {
              ...result.rows[0],
              skills: [],
            },
          },
          { status: 201 }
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
    logApiError('Employees POST error:', error)

    return NextResponse.json(
      { success: false, message: 'Failed to create employee' },
      { status: 500 }
    )
  }

  })
}