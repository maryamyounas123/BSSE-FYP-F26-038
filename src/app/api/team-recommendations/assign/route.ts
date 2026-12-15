import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, isManager } from '@/lib/auth'
import { pool } from '@/lib/db'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { hasPermission } from '@/lib/permissions'
import { canAccessProject, getAssignedEmployeeIds, getAssignedProjectIds } from '@/lib/project-access'
import {
  getCapacitySnapshots,
  lockEmployeesByIds,
  weeksForDateRange,
} from '@/lib/capacity'

const assignmentSchema = z.object({
  requirement_id: z.string().regex(/^[1-9]\d{0,17}$/),
  employee_allocations: z.array(
    z.object({
      employee_id: z.number().int().positive(),
      week_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      hours: z.number().min(0).max(168),
    }),
  ).min(1).max(1000),
  confirm_override: z.boolean().default(false),
}).superRefine((value, ctx) => {
  const keys = value.employee_allocations.map(
    (item) => `${item.employee_id}:${item.week_start}`,
  )

  if (new Set(keys).size !== keys.length) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'Duplicate employee/week allocation entries are not allowed',
      path: ['employee_allocations'],
    })
  }
})

/**
 * Must remain consistent with solver-service/app/model.py
 * Junior = 1, Mid = 3, Senior = 4, Advanced/Expert/Lead = 5.
 */
function levelRank(level: string | null | undefined): number {
  const normalized = String(level ?? '').trim().toLowerCase()

  const levels: Record<string, number> = {
    junior: 1,
    mid: 3,
    senior: 4,
    advanced: 5,
    expert: 5,
    lead: 5,
    '1': 1,
    '2': 2,
    '3': 3,
    '4': 4,
    '5': 5,
  }

  return levels[normalized] ?? 0
}

function dateOnly(value: string | Date): string {
  return value instanceof Date
    ? value.toISOString().slice(0, 10)
    : String(value).slice(0, 10)
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
  const authError = await authorizeApiRequest(
    request,
    'team_recommendations.view',
  )
  if (authError) return authError

  const user = await getAuthUser(request)
  if (!user) {
    return NextResponse.json(
      { message: 'Authentication required' },
      { status: 401 },
    )
  }

  const canViewBudget = await hasPermission(user, 'budget.view')

  const client: PoolClient = await pool.connect()

  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true)`,
      [String(user.tenantId)],
    )

    const assignedProjectIds = await getAssignedProjectIds(user, client)
    const rawProject = new URL(request.url).searchParams.get('project_id')
    const projectId = rawProject === null ? null : Number(rawProject)

    if (
      rawProject !== null &&
      (!Number.isSafeInteger(projectId) || Number(projectId) <= 0)
    ) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'Invalid project ID' },
        { status: 400 },
      )
    }

    const result = await client.query(
      `SELECT
         tr.id AS requirement_id,
         tr.project_id,
         p.name AS project_name,
         tr.headcount,
         tr.budget_cap,
         TO_CHAR(tr.delivery_start, 'YYYY-MM-DD') AS delivery_start,
         TO_CHAR(tr.delivery_end, 'YYYY-MM-DD') AS delivery_end,
         e.id AS employee_id,
         e.name AS employee_name,
         e.role AS employee_role,
         e.weekly_capacity,
         ta.created_at AS assigned_at
       FROM team_assignments ta
       JOIN team_requirements tr ON tr.id = ta.requirement_id
       JOIN projects p ON p.id = tr.project_id AND p.tenant_id = $1
       JOIN employees e ON e.id = ta.employee_id AND e.tenant_id = p.tenant_id
       WHERE ($2::integer IS NULL OR p.id = $2)
         AND ($3::integer[] IS NULL OR p.id = ANY($3::integer[]))
       ORDER BY p.name, ta.created_at DESC, e.name`,
      [user.tenantId, projectId, assignedProjectIds],
    )

    await client.query('COMMIT')

    return NextResponse.json({
      success: true,
      assignments: result.rows.map((row) => ({
        ...row,
        budget_cap: canViewBudget ? row.budget_cap : null,
      })),
    })
  } catch (error) {
    unstable_rethrow(error)

    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error(
        'Team assignments GET rollback error:',
        rollbackError,
      )
    })

    console.error('Team assignments GET error:', error)

    return NextResponse.json(
      {
        success: false,
        message: 'Failed to load team assignments',
      },
      { status: 500 },
    )
  } finally {
    client.release()
  }

  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
  const authError = await authorizeApiRequest(
    request,
    'team_recommendations.assign',
  )
  if (authError) return authError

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

  const canViewBudget = await hasPermission(user, 'budget.view')

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return NextResponse.json(
      { message: 'Invalid JSON body' },
      { status: 400 },
    )
  }

  const validation = assignmentSchema.safeParse(body)

  if (!validation.success) {
    return NextResponse.json(
      {
        message: 'Invalid assignment',
        errors: validation.error.flatten(),
      },
      { status: 400 },
    )
  }

  const {
    requirement_id,
    employee_allocations,
    confirm_override,
  } = validation.data

  if (confirm_override && !isManager(user.role)) {
    return NextResponse.json(
      {
        message:
          'Only Admin, Portfolio Manager, or Project Manager can approve a team override',
      },
      { status: 403 },
    )
  }

  const employeeIds = [
    ...new Set(
      employee_allocations.map((item) => item.employee_id),
    ),
  ]

  const client: PoolClient = await pool.connect()

  try {
    await client.query('BEGIN')

    await client.query(
      `SELECT set_config('app.tenant_id', $1, true)`,
      [String(user.tenantId)],
    )

    const req = await client.query(
      `SELECT
         tr.id,
         tr.headcount,
         tr.project_id,
         tr.budget_cap,
         p.name AS project_name,
         TO_CHAR(tr.delivery_start, 'YYYY-MM-DD') AS delivery_start,
         TO_CHAR(tr.delivery_end, 'YYYY-MM-DD') AS delivery_end
       FROM team_requirements tr
       JOIN projects p
         ON p.id = tr.project_id
        AND p.tenant_id = $2
       WHERE tr.id = $1
       FOR UPDATE OF tr`,
      [requirement_id, user.tenantId],
    )

    if (!req.rowCount) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'Team requirement not found' },
        { status: 404 },
      )
    }

    const requirement = req.rows[0]
    const projectId = Number(requirement.project_id)
    const budgetCap =
      requirement.budget_cap == null
        ? null
        : Number(requirement.budget_cap)

    if (!(await canAccessProject(user, projectId, client))) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'Team requirement not found' },
        { status: 404 },
      )
    }

    const assignedEmployeeIds = await getAssignedEmployeeIds(user)

    const inaccessibleEmployeeIds = employeeIds.filter(
      (id) =>
        assignedEmployeeIds !== null &&
        !assignedEmployeeIds.includes(id),
    )

    if (inaccessibleEmployeeIds.length > 0) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'You cannot assign one or more selected employees' },
        { status: 403 },
      )
    }

    if (employeeIds.length !== Number(requirement.headcount)) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        {
          message: 'Select exactly the required number of team members',
        },
        { status: 400 },
      )
    }

    /*
     * Load the original optimizer constraints.
     * Missing row means this is a legacy requirement and defaults apply.
     * SQL errors are not swallowed.
     */
    const requestResult = await client.query(
      `SELECT
         id,
         min_level,
         must_include,
         avoid,
         hours_per_week
       FROM recommendation_request
       WHERE requirement_id = $1
         AND tenant_id = $2
       LIMIT 1`,
      [requirement_id, user.tenantId],
    )

    const savedRequest = requestResult.rows[0] ?? null

    const minLevel = savedRequest
      ? Number(savedRequest.min_level)
      : 1

    const mustInclude: number[] = (
      savedRequest?.must_include ?? []
    ).map(Number)

    const avoid: number[] = (
      savedRequest?.avoid ?? []
    ).map(Number)

    const hoursPerWeek =
      savedRequest?.hours_per_week == null
        ? null
        : Number(savedRequest.hours_per_week)

    /*
     * Hard constraints: manager override cannot bypass these.
     */
    const missingMustInclude = mustInclude.filter(
      (id) => !employeeIds.includes(id),
    )

    if (missingMustInclude.length) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        {
          message: 'The selected team is missing required employees',
          missing_must_include: missingMustInclude,
        },
        { status: 409 },
      )
    }

    const forbiddenSelected = employeeIds.filter(
      (id) => avoid.includes(id),
    )

    if (forbiddenSelected.length) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        {
          message: 'The selected team contains employees marked as avoid',
          forbidden_employee_ids: forbiddenSelected,
        },
        { status: 409 },
      )
    }

    const expectedWeeks = weeksForDateRange(
      dateOnly(requirement.delivery_start),
      dateOnly(requirement.delivery_end),
    )

    const expectedWeekSet = new Set(expectedWeeks)
    const allocationMap = new Map<string, number>()

    for (const item of employee_allocations) {
      if (!expectedWeekSet.has(item.week_start)) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          {
            message: 'An allocation week is outside the delivery period',
            invalid_week: item.week_start,
          },
          { status: 400 },
        )
      }

      allocationMap.set(
        `${item.employee_id}:${item.week_start}`,
        item.hours,
      )
    }

    const missingEntries: Array<{
      employee_id: number
      week_start: string
    }> = []

    for (const employeeId of employeeIds) {
      for (const week of expectedWeeks) {
        if (!allocationMap.has(`${employeeId}:${week}`)) {
          missingEntries.push({
            employee_id: employeeId,
            week_start: week,
          })
        }
      }
    }

    if (missingEntries.length) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        {
          message:
            'Weekly target hours are required for every selected employee',
          missing_entries: missingEntries,
        },
        { status: 400 },
      )
    }

    /*
     * Enforce requested weekly hours per person, matching the optimizer.
     */
    if (hoursPerWeek != null) {
      const insufficientAllocations = employeeIds.flatMap(
        (employeeId) =>
          expectedWeeks
            .map((week) => ({
              employee_id: employeeId,
              week_start: week,
              requested_hours: hoursPerWeek,
              allocated_hours: Number(
                (allocationMap.get(`${employeeId}:${week}`) ?? 0).toFixed(2),
              ),
            }))
            .filter(
              (item) =>
                item.allocated_hours + 0.0001 < item.requested_hours,
            ),
      )

      if (insufficientAllocations.length) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          {
            message:
              'Each selected employee must meet the requested weekly hours',
            insufficient_allocations: insufficientAllocations,
          },
          { status: 409 },
        )
      }
    }

    // Lock only the selected employee rows in deterministic ID order to avoid tenant-wide contention.
    await lockEmployeesByIds(client, user.tenantId, employeeIds)

    const employees = await client.query(
      `SELECT id, name, weekly_capacity, hourly_rate
       FROM employees
       WHERE tenant_id = $1
         AND id = ANY($2::integer[])
       ORDER BY id`,
      [user.tenantId, employeeIds],
    )

    if (employees.rowCount !== employeeIds.length) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        {
          message: 'One or more employees are not in this workspace',
        },
        { status: 400 },
      )
    }

    /*
     * Budget validation uses actual employee hourly rates.
     * NULL, zero, or negative rates cannot be treated as valid rates
     * when a budget cap exists.
     */
    const missingRateEmployees = employees.rows
      .filter(
        (employee) =>
          employee.hourly_rate == null ||
          Number(employee.hourly_rate) <= 0,
      )
      .map((employee) => ({
        id: Number(employee.id),
        name: employee.name,
      }))

    if (budgetCap != null && missingRateEmployees.length) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        {
          message: canViewBudget
            ? 'Cannot validate the budget because one or more selected employees have no valid positive hourly rate'
            : 'The selected team cannot be validated against the requirement constraints',
          ...(canViewBudget ? { employees_missing_hourly_rate: missingRateEmployees } : {}),
        },
        { status: 409 },
      )
    }

    const rateById = new Map<number, number | null>(
      employees.rows.map((employee) => [
        Number(employee.id),
        employee.hourly_rate == null
          ? null
          : Number(employee.hourly_rate),
      ]),
    )

    const chosenCostKnown = employeeIds.every(
      (id) => rateById.get(id) != null,
    )

    const chosenCost = chosenCostKnown
      ? employee_allocations.reduce(
          (sum, item) =>
            sum +
            item.hours *
              (rateById.get(item.employee_id) ?? 0),
          0,
        )
      : null

    if (
      budgetCap != null &&
      chosenCost != null &&
      chosenCost > budgetCap
    ) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        {
          message: canViewBudget
            ? 'The selected team exceeds the approved budget cap'
            : 'The selected team cannot be assigned because it does not satisfy the requirement constraints',
          ...(canViewBudget ? {
            budget_cap: budgetCap,
            estimated_cost: Math.round(chosenCost),
            excess: Math.round(chosenCost - budgetCap),
          } : {}),
        },
        { status: 409 },
      )
    }

    /*
     * Validate collective skill coverage at the stricter of:
     * the skill's requested level or the request's min_level.
     */
    const requiredSkills = await client.query(
      `SELECT
         s.name,
         rs.required_level,
         es.employee_id,
         es.level AS employee_level
       FROM requirement_skills rs
       JOIN skills s ON s.id = rs.skill_id
       LEFT JOIN employee_skills es
         ON es.skill_id = rs.skill_id
        AND es.employee_id = ANY($2::integer[])
       WHERE rs.requirement_id = $1
       ORDER BY s.name`,
      [requirement_id, employeeIds],
    )

    const employeesWithRequiredSkills = new Set<number>()

    const skillGroups = new Map<
      string,
      {
        requiredLevel: string
        employeeLevels: string[]
      }
    >()

    for (const row of requiredSkills.rows) {
      const name = String(row.name)

      const group = skillGroups.get(name) ?? {
        requiredLevel: String(row.required_level ?? 'Junior'),
        employeeLevels: [],
      }

      if (row.employee_level !== null) {
        group.employeeLevels.push(String(row.employee_level))

        const requiredRank = Math.max(
          levelRank(String(row.required_level ?? 'Junior')),
          minLevel,
        )

        if (
          row.employee_id !== null &&
          levelRank(String(row.employee_level)) >= requiredRank
        ) {
          employeesWithRequiredSkills.add(Number(row.employee_id))
        }
      }

      skillGroups.set(name, group)
    }

    const missingSkills = [...skillGroups.entries()]
      .filter(([, skill]) => {
        const skillRequiredRank = levelRank(skill.requiredLevel)
        const requiredRank = Math.max(
          skillRequiredRank,
          minLevel,
        )

        return !skill.employeeLevels.some(
          (level) => levelRank(level) >= requiredRank,
        )
      })
      .map(([skill, value]) => ({
        skill,
        required_level: value.requiredLevel,
        minimum_level: minLevel,
      }))

    const employeesMissingRequiredSkills = employeeIds.filter(
      (employeeId) => !employeesWithRequiredSkills.has(employeeId),
    )

    if (
      skillGroups.size > 0 &&
      employeesMissingRequiredSkills.length > 0
    ) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        {
          message:
            'Every selected employee must have at least one required skill at the requested minimum level',
          employees_missing_required_skills:
            employeesMissingRequiredSkills,
        },
        { status: 409 },
      )
    }

    // Only allocations tracked by this requirement can be replaced or removed.
    const oldLinks = await client.query(
      `SELECT
         l.id AS link_id,
         l.team_assignment_id,
         l.employee_id,
         l.week_start,
         l.allocation_id,
         l.target_hours
       FROM team_assignment_allocation_links l
       WHERE l.tenant_id = $1
         AND l.requirement_id = $2
       ORDER BY l.employee_id, l.week_start
       FOR UPDATE`,
      [user.tenantId, requirement_id],
    )

    const oldLinkByKey = new Map<
      string,
      {
        link_id: number
        team_assignment_id: number
        allocation_id: number
        target_hours: number
      }
    >()

    for (const row of oldLinks.rows) {
      oldLinkByKey.set(
        `${Number(row.employee_id)}:${dateOnly(row.week_start)}`,
        {
          link_id: Number(row.link_id),
          team_assignment_id: Number(row.team_assignment_id),
          allocation_id: Number(row.allocation_id),
          target_hours: Number(row.target_hours),
        },
      )
    }

    const snapshots = await getCapacitySnapshots(
      client,
      user.tenantId,
      expectedWeeks,
      employeeIds,
    )

    const warnings: Array<{
      employee_id: number
      employee_name: string
      week_start: string
      target_hours: number
      available_hours: number
      over_capacity_hours: number
    }> = []

    for (const snapshot of snapshots) {
      const key = `${snapshot.employee_id}:${snapshot.week_start}`
      const targetHours = allocationMap.get(key) ?? 0
      const existing = oldLinkByKey.get(key)
      const replaceableHours = existing?.target_hours ?? 0

      const available = Math.max(
        0,
        snapshot.effective_capacity -
          (snapshot.booked_hours - replaceableHours),
      )

      if (targetHours > available) {
        warnings.push({
          employee_id: snapshot.employee_id,
          employee_name: snapshot.employee_name,
          week_start: snapshot.week_start,
          target_hours: targetHours,
          available_hours: Number(available.toFixed(2)),
          over_capacity_hours: Number(
            (targetHours - available).toFixed(2),
          ),
        })
      }
    }

    /*
     * Skill and capacity warnings can be approved by a manager.
     * Hard constraints above cannot be overridden.
     */
    if (
      (missingSkills.length > 0 || warnings.length > 0) &&
      !confirm_override
    ) {
      await client.query('ROLLBACK')

      return NextResponse.json(
        {
          message:
            'Manager confirmation is required to override team warnings',
          requires_confirmation: true,
          missing_skills: missingSkills,
          capacity_warnings: warnings,
        },
        { status: 409 },
      )
    }

    // Resolve employee accounts for notifications.
    const recipients = await client.query(
      `SELECT id, employee_id
       FROM users
       WHERE tenant_id = $1
         AND employee_id = ANY($2::integer[])`,
      [user.tenantId, employeeIds],
    )

    const userByEmployee = new Map<number, number>()

    for (const row of recipients.rows) {
      userByEmployee.set(
        Number(row.employee_id),
        Number(row.id),
      )
    }

    // Keep existing assignment rows for employees who remain selected.
    const oldAssignments = await client.query(
      `SELECT id, employee_id
       FROM team_assignments
       WHERE requirement_id = $1
       FOR UPDATE`,
      [requirement_id],
    )

    const assignmentByEmployee = new Map<number, number>()

    for (const row of oldAssignments.rows) {
      assignmentByEmployee.set(
        Number(row.employee_id),
        Number(row.id),
      )
    }

    const retainedIds = new Set(employeeIds)

    const removedAssignmentIds = oldAssignments.rows
      .filter(
        (row) => !retainedIds.has(Number(row.employee_id)),
      )
      .map((row) => Number(row.id))

    // Delete only tracked allocations for removed employees.
    const removedLinks = oldLinks.rows.filter(
      (row) => !retainedIds.has(Number(row.employee_id)),
    )

    for (const row of removedLinks) {
      await client.query(
        `DELETE FROM allocations
         WHERE id = $1
           AND tenant_id = $2`,
        [row.allocation_id, user.tenantId],
      )

      await client.query(
        `DELETE FROM team_assignment_allocation_links
         WHERE id = $1
           AND tenant_id = $2`,
        [row.link_id, user.tenantId],
      )
    }

    if (removedAssignmentIds.length) {
      await client.query(
        `DELETE FROM team_assignments
         WHERE id = ANY($1::integer[])`,
        [removedAssignmentIds],
      )
    }

    // Create assignment rows for newly selected employees.
    for (const employeeId of employeeIds) {
      if (!assignmentByEmployee.has(employeeId)) {
        const inserted = await client.query(
          `INSERT INTO team_assignments
             (requirement_id, employee_id)
           VALUES ($1, $2)
           RETURNING id`,
          [requirement_id, employeeId],
        )

        assignmentByEmployee.set(
          employeeId,
          Number(inserted.rows[0].id),
        )
      }
    }

    // Save final weekly target hours. These are replacement values, not additions.
    for (const employeeId of employeeIds) {
      const teamAssignmentId = assignmentByEmployee.get(employeeId)!

      for (const week of expectedWeeks) {
        const key = `${employeeId}:${week}`
        const targetHours = allocationMap.get(key) ?? 0
        const existing = oldLinkByKey.get(key)

        if (existing) {
          if (targetHours === 0) {
            await client.query(
              `DELETE FROM allocations
               WHERE id = $1
                 AND tenant_id = $2`,
              [existing.allocation_id, user.tenantId],
            )

            await client.query(
              `DELETE FROM team_assignment_allocation_links
               WHERE id = $1
                 AND tenant_id = $2`,
              [existing.link_id, user.tenantId],
            )

            continue
          }

          await client.query(
            `UPDATE allocations
             SET allocation_hours = $1
             WHERE id = $2
               AND tenant_id = $3`,
            [
              targetHours,
              existing.allocation_id,
              user.tenantId,
            ],
          )

          await client.query(
            `UPDATE team_assignment_allocation_links
             SET target_hours = $1,
                 team_assignment_id = $2
             WHERE id = $3
               AND tenant_id = $4`,
            [
              targetHours,
              teamAssignmentId,
              existing.link_id,
              user.tenantId,
            ],
          )
        } else {
          if (targetHours === 0) continue

          const insertedAllocation = await client.query(
            `INSERT INTO allocations
               (employee_id, project_id, allocation_hours, week_start, tenant_id)
             VALUES ($1, $2, $3, $4, $5)
             RETURNING id`,
            [
              employeeId,
              projectId,
              targetHours,
              week,
              user.tenantId,
            ],
          )

          await client.query(
            `INSERT INTO team_assignment_allocation_links
               (tenant_id, requirement_id, team_assignment_id,
                employee_id, project_id, allocation_id, week_start, target_hours)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              user.tenantId,
              requirement_id,
              teamAssignmentId,
              employeeId,
              projectId,
              insertedAllocation.rows[0].id,
              week,
              targetHours,
            ],
          )
        }
      }
    }

    // Remove tracked weeks that are no longer in the delivery range.
    for (const row of oldLinks.rows) {
      const week = dateOnly(row.week_start)
      const employeeId = Number(row.employee_id)

      if (
        !retainedIds.has(employeeId) ||
        expectedWeekSet.has(week)
      ) {
        continue
      }

      await client.query(
        `DELETE FROM allocations
         WHERE id = $1
           AND tenant_id = $2`,
        [row.allocation_id, user.tenantId],
      )

      await client.query(
        `DELETE FROM team_assignment_allocation_links
         WHERE id = $1
           AND tenant_id = $2`,
        [row.link_id, user.tenantId],
      )
    }

    // Audit assignment and explicit manager overrides.
    await client.query(
      `INSERT INTO audit_events
         (tenant_id, actor_id, action, entity_type, entity_id, metadata)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        user.tenantId,
        user.id ?? null,
        confirm_override
          ? 'team_assignment_overridden'
          : 'team_assigned',
        'team_requirement',
        String(requirement_id),
        JSON.stringify({
          project_id: projectId,
          employee_ids: employeeIds,
          employee_allocations,
          missing_skills: missingSkills,
          capacity_warnings: warnings,
          override_confirmed: confirm_override,
          budget_cap: budgetCap,
          estimated_cost: chosenCost,
          hours_per_week: hoursPerWeek,
          min_level: minLevel,
          must_include: mustInclude,
          avoid,
        }),
      ],
    )

    // Notify employees who have linked user accounts.
    for (const employeeId of employeeIds) {
      const userId = userByEmployee.get(employeeId)

      if (!userId) continue

      const employeeWeeks = employee_allocations
        .filter((item) => item.employee_id === employeeId)
        .sort((a, b) => a.week_start.localeCompare(b.week_start))

      const totalHours = employeeWeeks.reduce(
        (sum, item) => sum + item.hours,
        0,
      )

      const duration =
        `${requirement.delivery_start} to ${requirement.delivery_end}`

      const message =
        `You have been assigned to ${requirement.project_name}. ` +
        `Your planned allocation is ${totalHours} hours across ` +
        `${employeeWeeks.length} weeks (${duration}).`

      await client.query(
        `INSERT INTO notifications
           (tenant_id, recipient_id, type, message, related_project_id)
         VALUES ($1, $2, 'project_assignment', $3, $4)`,
        [
          user.tenantId,
          userId,
          message,
          projectId,
        ],
      )
    }

    /*
     * Staffing decisions feed the PM benchmark.
     * Do not suppress failures: if the decision cannot be recorded,
     * the assignment transaction must roll back.
     */
    await client.query(
      `INSERT INTO staffing_decision
         (tenant_id, request_id, decided_by, source,
          chosen_member_ids, chosen_cost, rationale)
       VALUES (
         $1,
         (SELECT id
          FROM recommendation_request
          WHERE requirement_id = $2
            AND tenant_id = $1
          LIMIT 1),
         $3, 'app_assign', $4::integer[], $5, $6
       )`,
      [
        user.tenantId,
        requirement_id,
        user.name ?? 'app-assign',
        employeeIds,
        chosenCost == null ? null : Math.round(chosenCost),
        confirm_override
          ? 'Assigned with manager override'
          : 'Assigned without warnings',
      ],
    )

    await client.query('COMMIT')

    return NextResponse.json({
      success: true,
      message: 'Team assigned and weekly allocations saved successfully',
      project_id: projectId,
      assigned_employee_ids: employeeIds,
      weeks: expectedWeeks,
      warnings,
      missing_skills: missingSkills,
      override_confirmed: confirm_override,
      estimated_cost: canViewBudget ? chosenCost : null,
      budget_cap: canViewBudget ? budgetCap : null,
    })
  } catch (error) {
    unstable_rethrow(error)

    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error(
        'Team assignment rollback error:',
        rollbackError,
      )
    })

    console.error('Team assignment POST error:', error)

    return NextResponse.json(
      {
        success: false,
        message: 'Failed to assign recommended team',
      },
      { status: 500 },
    )
  } finally {
    client.release()
  }

  })
}