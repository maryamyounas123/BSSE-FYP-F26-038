
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, isManager } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { getCapacitySnapshots } from '@/lib/capacity'
import { getAssignedEmployeeIds } from '@/lib/project-access'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

export async function GET(request: NextRequest) {
  const apiAuthorizationError = await authorizeApiRequest(request, 'dashboard.view')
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
      const manager =
        isManager(user.role) ||
        await hasPermission(user, 'projects.manage') ||
        await hasPermission(user, 'people.manage') ||
        await hasPermission(user, 'budget.view')

      if (!manager && user.employeeId === null) {
        return NextResponse.json(
          { message: 'Employee profile is not linked to this account' },
          { status: 403 },
        )
      }

      const assignedEmployeeIds = await getAssignedEmployeeIds(user)

      const projectResult = await pool.query(
        `SELECT p.id, p.name, p.status,
                TO_CHAR(p.start_date, 'YYYY-MM-DD') AS start_date,
                TO_CHAR(p.end_date, 'YYYY-MM-DD') AS end_date,
                CASE WHEN $2::boolean THEN p.budget ELSE NULL END AS budget,
                COALESCE(a.allocated_hours, 0) AS allocated_hours
         FROM projects p
         LEFT JOIN LATERAL (
           SELECT SUM(allocation_hours) AS allocated_hours
           FROM allocations
           WHERE tenant_id = p.tenant_id
             AND project_id = p.id
             AND ($2::boolean OR employee_id = $3)
         ) a ON TRUE
         WHERE p.tenant_id = $1
           AND ($4::boolean = false OR EXISTS (
             SELECT 1
             FROM project_managers pm
             WHERE pm.project_id = p.id
               AND pm.tenant_id = p.tenant_id
               AND pm.user_id = $5
           ))
           AND (
             $2::boolean
             OR EXISTS (
               SELECT 1
               FROM allocations own
               WHERE own.tenant_id = p.tenant_id
                 AND own.project_id = p.id
                 AND own.employee_id = $3
             )
           )
         ORDER BY p.end_date NULLS LAST, p.name`,
        [
          user.tenantId,
          manager,
          user.employeeId,
          user.role === 'Project Manager',
          user.id,
        ],
      )

      const weekResult = await pool.query(
        `SELECT TO_CHAR(
           date_trunc('week', CURRENT_DATE)::date,
           'YYYY-MM-DD'
         ) AS week_start`,
      )

      const weekStart = String(weekResult.rows[0].week_start)

      const capacitySnapshots = await getCapacitySnapshots(
        pool,
        user.tenantId,
        [weekStart],
        manager
          ? assignedEmployeeIds ?? undefined
          : [user.employeeId!],
      )

      const capacity = {
        week_start: weekStart,
        people_count: capacitySnapshots.length,
        weekly_capacity: capacitySnapshots.reduce(
          (total, row) => total + row.weekly_capacity,
          0,
        ),
        allocated_hours: capacitySnapshots.reduce(
          (total, row) => total + row.booked_hours,
          0,
        ),
        // This field represents total effective capacity,
        // not remaining free hours.
        available_capacity: capacitySnapshots.reduce(
          (total, row) => total + row.effective_capacity,
          0,
        ),
        overloaded_people: capacitySnapshots.filter(
          (row) => row.overallocated_hours > 0,
        ).length,
      }

      const projects = projectResult.rows

      const statuses = projects.reduce<Record<string, number>>(
        (counts, project) => {
          const status = String(project.status ?? 'planning')
          counts[status] = (counts[status] ?? 0) + 1
          return counts
        },
        {},
      )

      const availableCapacity = Number(capacity.available_capacity)
      const allocatedHours = Number(capacity.allocated_hours)

      return NextResponse.json({
        success: true,
        tenantName: user.tenantName,
        tenantLogoUrl: user.tenantLogoUrl,
        week_start: capacity.week_start,
        projects: projects.slice(0, 5),
        summary: {
          project_count: projects.length,
          active_projects: statuses.active ?? 0,
          planning_projects: statuses.planning ?? 0,
          on_hold_projects: statuses['on-hold'] ?? 0,
          completed_projects: statuses.completed ?? 0,
          planned_budget: manager
            ? projects.reduce(
                (total, project) => total + Number(project.budget ?? 0),
                0,
              )
            : null,
          people_count: Number(capacity.people_count),
          weekly_capacity: Number(capacity.weekly_capacity),
          available_capacity: availableCapacity,
          allocated_hours: allocatedHours,
          utilization: availableCapacity > 0
            ? Number(
                ((allocatedHours / availableCapacity) * 100).toFixed(1),
              )
            : 0,
          overloaded_people: Number(capacity.overloaded_people),
        },
      })
    })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Dashboard GET error:', error)

    return NextResponse.json(
      { message: 'Failed to load dashboard data' },
      { status: 500 },
    )
  }
}
