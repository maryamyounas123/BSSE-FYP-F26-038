import { withRequestTenant } from '@/lib/auth'

import { unstable_rethrow } from 'next/navigation'

import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import {
  acquireEmployeeMutex,
  getCapacityOverloads,
  getCapacitySnapshots,
  isoDate,
} from '@/lib/capacity'
import { canAccessEmployee } from '@/lib/project-access'
import { writeAuditEvent } from '@/lib/audit'
import { hasPermission } from '@/lib/permissions'
import { departmentForJobTitle, isEmployeeJobTitle } from '@/lib/employee-catalog'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { employeeSkillsHasExtendedColumns } from '@/lib/schema-probes'

const employeeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  role: z.string().trim().min(1).max(100),
  department: z.string().trim().min(1).max(100),
  weekly_capacity: z.number().positive().max(168),
  performance_rating: z.number().min(1).max(5).multipleOf(0.5).nullable().optional(),
  skills: z.array(z.object({
    name: z.string().trim().min(1).max(40),
    level: z.enum(['Beginner', 'Intermediate', 'Advanced', 'Expert']),
    years_experience: z.number().finite().nonnegative().default(0),
    certified: z.boolean().default(false),
    projects_done: z.number().int().nonnegative().default(0),
  }).strict()).max(100).optional(),
}).strict().refine(
  (data) =>
    !data.skills ||
    new Set(data.skills.map((skill) => skill.name.toLowerCase())).size === data.skills.length,
  { message: 'A skill may only be assigned once to an employee' },
)

type RouteContext = {
  params: Promise<{ id: string }>
}

export async function GET(
  request: NextRequest,
  { params }: RouteContext
) {
  return withRequestTenant(request, async () => {
  const apiAuthorizationError = await authorizeApiRequest(request, 'people.view')
  if (apiAuthorizationError) return apiAuthorizationError

  try {
    const user = await getAuthUser(request)

    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 }
      )
    }

    const employeeId = Number((await params).id)

    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
      return NextResponse.json(
        { message: 'Invalid employee ID' },
        { status: 400 }
      )
    }

    if (!(await canAccessEmployee(user, employeeId))) {
      return NextResponse.json(
        { message: 'Employee not found' },
        { status: 404 }
      )
    }

    // Permission and employee-level access are both checked.
    // This permission only controls profile editing/deleting.
    const canManagePeople = await hasPermission(user, 'people.manage')

    const client = await pool.connect()

    try {
      await client.query('BEGIN')

      // Set tenant context for all queries in this transaction.
      await client.query(
        `SELECT set_config('app.tenant_id', $1, true)`,
        [String(user.tenantId)]
      )

      // LEFT JOIN keeps employees visible even when they have no login account.
      const employeeResult = await client.query(
        
        `SELECT
           e.id,
           e.name,
           e.role,
           e.department,
           e.weekly_capacity,
           e.performance_rating,
           u.email
         FROM employees e
         LEFT JOIN users u
           ON u.employee_id = e.id
          AND u.tenant_id = e.tenant_id
         WHERE e.id = $1
           AND e.tenant_id = $2`,
        [employeeId, user.tenantId],
      )

      if (employeeResult.rowCount === 0) {
        await client.query('ROLLBACK')

        return NextResponse.json(
          { message: 'Employee not found' },
          { status: 404 }
        )
      }

      const [
        skillsResult,
        allocationsResult,
        bookingsResult,
        leavesResult,
      ] = await Promise.all([
        employeeSkillsHasExtendedColumns().then((hasExtended) =>
          client.query(
            hasExtended
              ? `SELECT s.name, es.level,
                        es.years_experience, es.certified, es.projects_done
                 FROM employee_skills es
                 JOIN skills s ON s.id = es.skill_id
                 WHERE es.employee_id = $1
                 ORDER BY s.name`
              : `SELECT s.name, es.level,
                        0           AS years_experience,
                        false       AS certified,
                        0           AS projects_done
                 FROM employee_skills es
                 JOIN skills s ON s.id = es.skill_id
                 WHERE es.employee_id = $1
                 ORDER BY s.name`,
            [employeeId],
          )
        ),

        client.query(
          `SELECT
             a.id,
             p.name AS project,
             p.status,
             a.week_start,
             a.allocation_hours
           FROM allocations a
           JOIN projects p
             ON p.id = a.project_id
            AND p.tenant_id = a.tenant_id
           WHERE a.employee_id = $1
             AND a.tenant_id = $2
             AND (
               $3::boolean = false
               OR EXISTS (
                 SELECT 1
                 FROM project_managers pm
                 WHERE pm.project_id = a.project_id
                   AND pm.tenant_id = a.tenant_id
                   AND pm.user_id = $4
               )
             )
           ORDER BY a.week_start DESC, a.id`,
          [
            employeeId,
            user.tenantId,
            user.role === 'Project Manager',
            user.id,
          ],
        ),

        client.query(
          `SELECT
             weeks.week_start,
             COALESCE(SUM(a.allocation_hours), 0) AS booked_hours
           FROM generate_series(
             date_trunc('week', CURRENT_DATE)::date,
             date_trunc('week', CURRENT_DATE)::date + 77,
             interval '7 days'
           ) AS weeks(week_start)
           LEFT JOIN allocations a
             ON a.week_start = weeks.week_start::date
            AND a.employee_id = $1
            AND a.tenant_id = $2
           GROUP BY weeks.week_start
           ORDER BY weeks.week_start`,
          [employeeId, user.tenantId],
        ),

        client.query(
          `SELECT
             id,
             type,
             start_date,
             end_date,
             status,
             hours_per_day,
             reason,
             created_at
           FROM leaves
           WHERE employee_id = $1
             AND tenant_id = $2
           ORDER BY start_date DESC, id DESC`,
          [employeeId, user.tenantId],
        ),
      ])

      const employee = employeeResult.rows[0]
      const capacity = Number(employee.weekly_capacity)

      const weekStarts = bookingsResult.rows.map(
        (row) => isoDate(row.week_start)
      )

      const capacitySnapshots = await getCapacitySnapshots(
        client,
        user.tenantId,
        weekStarts,
        [employeeId],
      )

      const allocations = allocationsResult.rows.map((row) => {
        const weekStart = isoDate(row.week_start)
        const [year, month, day] = weekStart.split('-').map(Number)

        const weekEnd = new Date(
          Date.UTC(year, month - 1, day + 6)
        ).toISOString().slice(0, 10)

        const status = String(row.status).toLowerCase()

        return {
          id: String(row.id),
          project: row.project,
          status:
            status === 'planning'
              ? 'Planned'
              : status === 'active'
                ? 'Active'
                : 'On Hold',
          start: weekStart,
          end: weekEnd,
          hoursPerWeek: Number(row.allocation_hours),
        }
      })

      const leave = leavesResult.rows.map((row) => {
        const hours = Number(row.hours_per_day)

        return {
          id: String(row.id),
          type: row.type,
          from: isoDate(row.start_date),
          to: isoDate(row.end_date),
          status:
            String(row.status).charAt(0).toUpperCase() +
            String(row.status).slice(1),
          duration: hours <= capacity / 10 ? 'Half day' : 'Full day',
          reason: row.reason ?? undefined,
          requestedOn: row.created_at
            ? new Date(row.created_at).toISOString().slice(0, 10)
            : undefined,
        }
      })

      const responseEmployee = {
        id: String(employee.id),
        employeeId: String(employee.id),
        name: employee.name,
        email: employee.email ?? '',
        role: employee.role ?? '',
        department: employee.department ?? '',
        team: employee.department ?? '',
        location: 'Not recorded',
        status: null,
        weeklyCapacity: capacity,
        performanceRating:
          employee.performance_rating == null
            ? null
            : Number(employee.performance_rating),
        capacityByWeek: capacitySnapshots.map((snapshot) => ({
          weekStart: snapshot.week_start,
          effectiveCapacity: snapshot.effective_capacity,
          bookedHours: snapshot.booked_hours,
          availableHours: snapshot.available_hours,
          overallocatedHours: snapshot.overallocated_hours,
        })),
        costRate: null,
        canManage: canManagePeople,
        canDelete: canManagePeople,
        skills: skillsResult.rows.map((skill) => ({
          name: skill.name,
          level: skill.level,
          yearsExperience: Number(skill.years_experience) || 0,
          certified: skill.certified === true,
          projectsDone: Number(skill.projects_done) || 0,
        })),
        allocations,
        bookedHours: bookingsResult.rows.map(
          (row) => Number(row.booked_hours)
        ),
        leave,
      }

      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        employee: responseEmployee,
      })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Employee GET error:', error)

    return NextResponse.json(
      { message: 'Failed to fetch employee' },
      { status: 500 }
    )
  }

  })
}

export async function PUT(
  request: NextRequest,
  { params }: RouteContext
) {
  return withRequestTenant(request, async () => {
  const apiAuthorizationError = await authorizeApiRequest(request, 'people.manage')
  if (apiAuthorizationError) return apiAuthorizationError

  if (!hasSameOrigin(request)) {
    return NextResponse.json(
      { message: 'Invalid request origin' },
      { status: 403 }
    )
  }

  let releaseEmployeeMutex: (() => void) | undefined

  try {
    const user = await getAuthUser(request)

    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 }
      )
    }

    const { id } = await params
    const employeeId = Number(id)

    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
      return NextResponse.json(
        { success: false, message: 'Invalid employee ID' },
        { status: 400 }
      )
    }

    if (!(await canAccessEmployee(user, employeeId))) {
      return NextResponse.json(
        { success: false, message: 'Employee not found' },
        { status: 404 }
      )
    }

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

    const {
      name,
      role,
      weekly_capacity,
      performance_rating,
      skills,
    } = validation.data

    if (!isEmployeeJobTitle(role)) {
      return NextResponse.json(
        { success: false, message: 'Select a valid employee job title.' },
        { status: 400 }
      )
    }

    const department = departmentForJobTitle(role)

    if (validation.data.department !== department) {
      return NextResponse.json(
        { success: false, message: 'Department does not match the selected job title.' },
        { status: 400 }
      )
    }

    if (!department) {
      return NextResponse.json(
        { success: false, message: 'The selected job title has no department mapping.' },
        { status: 400 }
      )
    }

    releaseEmployeeMutex = await acquireEmployeeMutex(
      user.tenantId,
      employeeId
    )

    const client = await pool.connect()

    try {
      await client.query('BEGIN')

      await client.query(
        `SELECT set_config('app.tenant_id', $1, true)`,
        [String(user.tenantId)]
      )

      const currentEmployee = await client.query(
        `SELECT id, name, role, department, weekly_capacity, performance_rating
         FROM employees
         WHERE id = $1 AND tenant_id = $2
         FOR UPDATE`,
        [employeeId, user.tenantId],
      )

      if (currentEmployee.rowCount === 0) {
        await client.query('ROLLBACK')

        return NextResponse.json(
          { success: false, message: 'Employee not found' },
          { status: 404 }
        )
      }

      const result = await client.query(
        `UPDATE employees
         SET name = $1,
             role = $2,
             department = $3,
             weekly_capacity = $4,
             performance_rating = $5
         WHERE id = $6 AND tenant_id = $7
         RETURNING id, tenant_id, name, role, department, weekly_capacity,
                   performance_rating`,
        [
          name,
          role,
          department,
          weekly_capacity,
          performance_rating === undefined
            ? currentEmployee.rows[0].performance_rating
            : performance_rating,
          employeeId,
          user.tenantId,
        ],
      )

      if (result.rowCount === 0) {
        await client.query('ROLLBACK')

        return NextResponse.json(
          { success: false, message: 'Employee not found' },
          { status: 404 }
        )
      }

      if (skills) {
        await client.query(
          'DELETE FROM employee_skills WHERE employee_id = $1',
          [employeeId]
        )

        const hasExtended = await employeeSkillsHasExtendedColumns()
        for (const skill of skills) {
          const skillResult = await client.query(
            `INSERT INTO skills (name)
             VALUES ($1)
             ON CONFLICT (name) DO UPDATE SET name = EXCLUDED.name
             RETURNING id`,
            [skill.name],
          )

          if (hasExtended) {
            await client.query(
              `INSERT INTO employee_skills
                 (employee_id, skill_id, level, years_experience, certified, projects_done)
               VALUES ($1, $2, $3, $4, $5, $6)`,
              [
                employeeId,
                skillResult.rows[0].id,
                skill.level,
                skill.years_experience,
                skill.certified,
                skill.projects_done,
              ],
            )
          } else {
            // Migration not yet applied — insert only the baseline columns
            await client.query(
              `INSERT INTO employee_skills (employee_id, skill_id, level)
               VALUES ($1, $2, $3)`,
              [employeeId, skillResult.rows[0].id, skill.level],
            )
          }
        }
      }

      await writeAuditEvent(client, {
        tenantId: user.tenantId,
        actorId: user.id,
        action: 'employee.updated',
        entityType: 'employee',
        entityId: employeeId,
        metadata: {
          before: currentEmployee.rows[0],
          after: {
            name,
            role,
            department,
            weekly_capacity,
            performance_rating:
              performance_rating === undefined
                ? currentEmployee.rows[0].performance_rating
                : performance_rating,
          },
        },
      })

      const affectedWeeks = await client.query(
        `SELECT DISTINCT week_start
         FROM allocations
         WHERE employee_id = $1
           AND tenant_id = $2
           AND week_start >= date_trunc('week', CURRENT_DATE)::date
         ORDER BY week_start`,
        [employeeId, user.tenantId],
      )

      const overloads = await getCapacityOverloads(
        client,
        user.tenantId,
        affectedWeeks.rows.map((row) => isoDate(row.week_start)),
        [employeeId],
      )

      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        message: 'Employee updated successfully',
        employee: result.rows[0],
        capacity_overloads: overloads,
      })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Employee PUT error:', error)

    return NextResponse.json(
      { success: false, message: 'Failed to update employee' },
      { status: 500 }
    )
  } finally {
    releaseEmployeeMutex?.()
  }

  })
}

// DELETE: Delete employee
export async function DELETE(
  request: NextRequest,
  { params }: RouteContext
) {
  return withRequestTenant(request, async () => {
  const apiAuthorizationError = await authorizeApiRequest(request, 'people.manage')
  if (apiAuthorizationError) return apiAuthorizationError

  if (!hasSameOrigin(request)) {
    return NextResponse.json(
      { message: 'Invalid request origin' },
      { status: 403 }
    )
  }

  try {
    const user = await getAuthUser(request)

    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 }
      )
    }

    const { id } = await params
    const employeeId = Number(id)

    if (!Number.isSafeInteger(employeeId) || employeeId <= 0) {
      return NextResponse.json(
        { success: false, message: 'Invalid employee ID' },
        { status: 400 }
      )
    }

    if (!(await canAccessEmployee(user, employeeId))) {
      return NextResponse.json(
        { success: false, message: 'Employee not found' },
        { status: 404 }
      )
    }

    const client = await pool.connect()

    try {
      await client.query('BEGIN')

      await client.query(
        `SELECT set_config('app.tenant_id', $1, true)`,
        [String(user.tenantId)]
      )

      const result = await client.query(
        `DELETE FROM employees
         WHERE id = $1 AND tenant_id = $2
         RETURNING id, name, tenant_id`,
        [employeeId, user.tenantId],
      )

      if (result.rowCount === 0) {
        await client.query('ROLLBACK')

        return NextResponse.json(
          { success: false, message: 'Employee not found' },
          { status: 404 }
        )
      }

      await writeAuditEvent(client, {
        tenantId: user.tenantId,
        actorId: user.id,
        action: 'employee.deleted',
        entityType: 'employee',
        entityId: employeeId,
        metadata: { name: result.rows[0].name },
      })

      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        message: 'Employee deleted successfully',
        employee: result.rows[0],
      })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Employee DELETE error:', error)

    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error.code === '23503' || error.code === '23514')
    ) {
      return NextResponse.json(
        {
          success: false,
          message: 'This employee has linked accounts, allocations, hours or leave records and cannot be deleted.',
        },
        { status: 409 },
      )
    }

    return NextResponse.json(
      {
        success: false,
        message: 'Failed to delete employee. The employee may have related records.',
      },
      { status: 500 }
    )
  }

  })
}
