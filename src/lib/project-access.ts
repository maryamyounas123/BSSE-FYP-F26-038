
import type { PoolClient } from 'pg'
import type { AuthUser } from '@/lib/auth'
import { pool } from '@/lib/db'

/**
 * null means workspace-wide access; [] means no assigned projects/employees.
 * Project Managers are scoped by explicit project-manager assignments.
 * Team Members and QA Engineers are scoped to projects/records assigned to their employee profile.
 */
export async function getAssignedProjectIds(
  user: AuthUser,
  client?: PoolClient
): Promise<number[] | null> {
  const db = client ?? pool

  if (user.role === 'Project Manager') {
    const result = await db.query(
      `SELECT pm.project_id
       FROM project_managers pm
       JOIN projects p ON p.id = pm.project_id AND p.tenant_id = pm.tenant_id
       WHERE pm.user_id = $1 AND pm.tenant_id = $2`,
      [user.id, user.tenantId],
    )
    return result.rows.map((row) => Number(row.project_id))
  }

  if (user.role === 'Team Member' || user.role === 'QA Engineer') {
    if (user.employeeId === null) return []

    const result = await db.query(
      `SELECT project_id FROM allocations
       WHERE tenant_id = $1 AND employee_id = $2
       UNION
       SELECT tr.project_id
       FROM team_assignments ta
       JOIN team_requirements tr ON tr.id = ta.requirement_id
       JOIN projects p ON p.id = tr.project_id
       WHERE p.tenant_id = $1 AND ta.employee_id = $2`,
      [user.tenantId, user.employeeId],
    )
    return result.rows.map((row) => Number(row.project_id))
  }

  return null
}

export async function getAssignedEmployeeIds(user: AuthUser): Promise<number[] | null> {
  if (user.role === 'Project Manager') {
    const result = await pool.query(
      `SELECT employee_id FROM (
         SELECT a.employee_id
         FROM allocations a
         JOIN project_managers pm
           ON pm.project_id = a.project_id AND pm.tenant_id = a.tenant_id
         WHERE pm.user_id = $1 AND pm.tenant_id = $2
         UNION
         SELECT ta.employee_id
         FROM team_assignments ta
         JOIN team_requirements tr ON tr.id = ta.requirement_id
         JOIN project_managers pm
           ON pm.project_id = tr.project_id AND pm.tenant_id = $2
         WHERE pm.user_id = $1 AND ta.employee_id IS NOT NULL
       ) assigned
       ORDER BY employee_id`,
      [user.id, user.tenantId],
    )
    return result.rows.map((row) => Number(row.employee_id))
  }

  if (user.role === 'Team Member' || user.role === 'QA Engineer') {
    return user.employeeId === null ? [] : [user.employeeId]
  }

  return null
}

export async function canAccessEmployee(user: AuthUser, employeeId: number): Promise<boolean> {
  const ids = await getAssignedEmployeeIds(user)
  return ids === null || ids.includes(employeeId)
}

export async function canAccessProject(
  user: AuthUser,
  projectId: number,
  client?: PoolClient
): Promise<boolean> {
  const ids = await getAssignedProjectIds(user, client)
  return ids === null || ids.includes(projectId)
}
