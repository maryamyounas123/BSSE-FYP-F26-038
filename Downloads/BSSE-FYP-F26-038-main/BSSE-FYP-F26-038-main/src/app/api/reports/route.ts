
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { calculatePriorityScore } from '@/lib/demand-priority'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { canAccessProject, getAssignedProjectIds } from '@/lib/project-access'
import { getCapacitySnapshots } from '@/lib/capacity'
import { evaluateProjectHealth } from '@/lib/health-model'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const reportSchema = z.object({
  report_type: z.enum([
    'Weekly portfolio status',
    'Monthly executive summary',
    'Capacity forecast',
    'Project cost summary',
    'Demand ranking',
    'Delivery risk summary',
  ]),
  scope_project_id: z.number().int().positive().nullable().optional(),
  period_start: z.string().date(),
  period_end: z.string().date(),
  output_format: z.enum(['csv', 'print']),
})

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'reports.view',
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

      return await runWithTenantDbContext(user.tenantId, async () => {
        const assignedProjectIds = await getAssignedProjectIds(user)

        const result = await pool.query(
          `SELECT
             r.id,
             r.report_type,
             r.scope_project_id,
             p.name AS project_name,
             TO_CHAR(r.period_start, 'YYYY-MM-DD') AS period_start,
             TO_CHAR(r.period_end, 'YYYY-MM-DD') AS period_end,
             r.output_format,
             r.generated_by,
             u.name AS generated_by_name,
             r.created_at
           FROM generated_reports r
           LEFT JOIN projects p
             ON p.id = r.scope_project_id
             AND p.tenant_id = r.tenant_id
           JOIN users u
             ON u.id = r.generated_by
             AND u.tenant_id = r.tenant_id
           WHERE r.tenant_id = $1
             AND (
               $2::integer[] IS NULL
               OR r.scope_project_id = ANY($2::integer[])
               OR (
                 r.scope_project_id IS NULL
                 AND r.generated_by = $3
               )
             )
           ORDER BY r.created_at DESC
           LIMIT 100`,
          [user.tenantId, assignedProjectIds, user.id],
        )

        return NextResponse.json({
          success: true,
          reports: result.rows.map((row) => ({
            ...row,
            id: String(row.id),
          })),
        })
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Reports GET error:', error)

      return NextResponse.json(
        { success: false, message: 'Failed to load reports' },
        { status: 500 },
      )
    }
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'reports.create',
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

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { message: 'Invalid JSON body' },
        { status: 400 },
      )
    }

    const validation = reportSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        {
          message: 'Invalid report parameters',
          errors: validation.error.flatten(),
        },
        { status: 400 },
      )
    }

    const input = validation.data

    return await runWithTenantDbContext(user.tenantId, async () => {
      const canViewBudget = await hasPermission(user, 'budget.view')

      if (
        input.report_type === 'Project cost summary' &&
        !canViewBudget
      ) {
        return NextResponse.json(
          { message: 'Budget permission required for project cost reports' },
          { status: 403 },
        )
      }

      const assignedProjectIds = await getAssignedProjectIds(user)

      if (
        assignedProjectIds !== null &&
        input.scope_project_id == null
      ) {
        return NextResponse.json(
          {
            message: 'Select one of your assigned projects for this report',
          },
          { status: 400 },
        )
      }

      if (
        input.scope_project_id != null &&
        !(await canAccessProject(user, input.scope_project_id))
      ) {
        return NextResponse.json(
          { message: 'Project not found' },
          { status: 404 },
        )
      }

      if (input.period_end < input.period_start) {
        return NextResponse.json(
          { message: 'End date cannot be before start date' },
          { status: 400 },
        )
      }

      try {
        const [
          projects,
          actualHours,
          plannedHours,
          requests,
          budgetChanges,
          capacity,
          weekRes,
        ] = await Promise.all([
          pool.query(
            `SELECT
               p.id,
               p.name,
               p.status,
               TO_CHAR(p.start_date, 'YYYY-MM-DD') AS start_date,
               TO_CHAR(p.end_date, 'YYYY-MM-DD') AS end_date,
               CASE
                 WHEN $4::boolean THEN p.budget
                 ELSE NULL
               END AS budget
             FROM projects p
             WHERE p.tenant_id = $1
               AND ($2::integer IS NULL OR p.id = $2)
               AND ($3::integer[] IS NULL OR p.id = ANY($3::integer[]))
             ORDER BY p.name`,
            [
              user.tenantId,
              input.scope_project_id ?? null,
              assignedProjectIds,
              canViewBudget,
            ],
          ),

          pool.query(
            `SELECT
               t.project_id,
               p.name AS project_name,
               SUM(t.hours) AS actual_hours,
               CASE
                 WHEN $6::boolean
                 THEN SUM(t.hours * COALESCE(e.hourly_rate, 0))
                 ELSE NULL
               END AS actual_cost
             FROM weekly_time_entries t
             JOIN projects p
               ON p.id = t.project_id
               AND p.tenant_id = t.tenant_id
             LEFT JOIN employees e
               ON e.id = t.employee_id
               AND e.tenant_id = t.tenant_id
             WHERE t.tenant_id = $1
               AND t.status = 'approved'
               AND t.week_start BETWEEN $2::date AND $3::date
               AND ($4::integer IS NULL OR t.project_id = $4)
               AND ($5::integer[] IS NULL OR t.project_id = ANY($5::integer[]))
             GROUP BY t.project_id, p.name
             ORDER BY p.name`,
            [
              user.tenantId,
              input.period_start,
              input.period_end,
              input.scope_project_id ?? null,
              assignedProjectIds,
              canViewBudget,
            ],
          ),

          pool.query(
            `SELECT
               a.project_id,
               SUM(a.allocation_hours) AS planned_hours,
               CASE
                 WHEN $6::boolean
                 THEN SUM(a.allocation_hours * COALESCE(e.hourly_rate, 0))
                 ELSE NULL
               END AS committed_cost
             FROM allocations a
             LEFT JOIN employees e
               ON e.id = a.employee_id
               AND e.tenant_id = a.tenant_id
             WHERE a.tenant_id = $1
               AND a.week_start BETWEEN $2::date AND $3::date
               AND ($4::integer IS NULL OR a.project_id = $4)
               AND ($5::integer[] IS NULL OR a.project_id = ANY($5::integer[]))
             GROUP BY a.project_id`,
            [
              user.tenantId,
              input.period_start,
              input.period_end,
              input.scope_project_id ?? null,
              assignedProjectIds,
              canViewBudget,
            ],
          ),

          pool.query(
            `SELECT
               id,
               title,
               business_value,
               urgency,
               status,
               CASE
                 WHEN $3::boolean THEN budget_cap
                 ELSE NULL
               END AS budget_cap,
               created_at
             FROM demand_requests
             WHERE tenant_id = $1
               AND $2::boolean = false
             ORDER BY created_at DESC`,
            [
              user.tenantId,
              assignedProjectIds !== null,
              canViewBudget,
            ],
          ),

          pool.query(
            `SELECT
               status,
               COUNT(*)::int AS count,
               CASE
                 WHEN $4::boolean
                 THEN COALESCE(SUM(requested_amount), 0)
                 ELSE NULL
               END AS requested_amount
             FROM budget_change_requests
             WHERE tenant_id = $1
               AND ($2::integer IS NULL OR project_id = $2)
               AND ($3::integer[] IS NULL OR project_id = ANY($3::integer[]))
             GROUP BY status
             ORDER BY status`,
            [
              user.tenantId,
              input.scope_project_id ?? null,
              assignedProjectIds,
              canViewBudget,
            ],
          ),

          pool.query(
            `SELECT
               COUNT(*)::int AS people_count,
               COALESCE(SUM(weekly_capacity), 0) AS weekly_capacity
             FROM employees e
             WHERE e.tenant_id = $1
               AND (
                 $2::integer IS NULL
                 OR EXISTS (
                   SELECT 1
                   FROM allocations a
                   WHERE a.tenant_id = e.tenant_id
                     AND a.employee_id = e.id
                     AND a.project_id = $2
                 )
               )`,
            [
              user.tenantId,
              assignedProjectIds !== null
                ? input.scope_project_id ?? null
                : null,
            ],
          ),

          pool.query(
            `SELECT TO_CHAR(
               date_trunc('week', CURRENT_DATE)::date,
               'YYYY-MM-DD'
             ) AS week_start`,
          ),
        ])

        if (
          input.scope_project_id !== undefined &&
          input.scope_project_id !== null &&
          !projects.rowCount
        ) {
          return NextResponse.json(
            { message: 'Project not found' },
            { status: 404 },
          )
        }

        const weekStart = String(weekRes.rows[0].week_start)

        const snapshots = await getCapacitySnapshots(
          pool,
          user.tenantId,
          [weekStart],
        )

        const overloadedIds = new Set(
          snapshots
            .filter((s) => s.overallocated_hours > 0)
            .map((s) => s.employee_id),
        )

        const memberRows = await pool.query(
          `SELECT DISTINCT project_id, employee_id
           FROM allocations
           WHERE tenant_id = $1`,
          [user.tenantId],
        )

        const projectMembers = new Map<number, number[]>()

        for (const r of memberRows.rows) {
          const pid = Number(r.project_id)
          const list = projectMembers.get(pid) ?? []
          list.push(Number(r.employee_id))
          projectMembers.set(pid, list)
        }

        const predictionMap = new Map<number, number>()

        if (canViewBudget) {
          try {
            const predCheck = await pool.query(
              `SELECT to_regclass('public.prediction_result') AS tbl`,
            )

            if (predCheck.rows[0]?.tbl) {
              const predRows = await pool.query(
                `SELECT DISTINCT ON (project_id)
                   project_id, risk_score
                 FROM prediction_result
                 WHERE tenant_id = $1
                 ORDER BY project_id, created_at DESC`,
                [user.tenantId],
              )

              for (const pr of predRows.rows) {
                predictionMap.set(
                  Number(pr.project_id),
                  Number(pr.risk_score),
                )
              }
            }
          } catch {
            // Non-blocking
          }
        }

        const plannedByProject = new Map<
          number,
          { hours: number; cost: number }
        >(
          plannedHours.rows.map((row) => [
            Number(row.project_id),
            {
              hours: Number(row.planned_hours ?? 0),
              cost: canViewBudget
                ? Number(row.committed_cost ?? 0)
                : 0,
            },
          ]),
        )

        const actualByProject = new Map<
          number,
          { hours: number; cost: number }
        >(
          actualHours.rows.map((row) => [
            Number(row.project_id),
            {
              hours: Number(row.actual_hours ?? 0),
              cost: canViewBudget
                ? Number(row.actual_cost ?? 0)
                : 0,
            },
          ]),
        )

        const rankedRequests = requests.rows
          .map((row) => ({
            ...row,
            id: String(row.id),
            priority_score: calculatePriorityScore(
              row.business_value,
              row.urgency,
            ),
          }))
          .sort((a, b) => b.priority_score - a.priority_score)

        const enrichedProjects = projects.rows.map((project) => {
          const pid = Number(project.id)
          const members = projectMembers.get(pid) ?? []

          const overloadedCount = members.filter(
            (id) => overloadedIds.has(id),
          ).length

          const memberSnaps = snapshots.filter(
            (s) => members.includes(s.employee_id),
          )

          const avgUtilizationPct =
            memberSnaps.length > 0
              ? memberSnaps.reduce(
                  (acc, s) =>
                    acc +
                    (s.effective_capacity > 0
                      ? (s.booked_hours / s.effective_capacity) * 100
                      : 0),
                  0,
                ) / memberSnaps.length
              : 0

          const planned = plannedByProject.get(pid) ?? {
            hours: 0,
            cost: 0,
          }

          const actual = actualByProject.get(pid) ?? {
            hours: 0,
            cost: 0,
          }

          const health = evaluateProjectHealth({
            projectId: pid,
            projectName: String(project.name),
            budgetTotal: canViewBudget
              ? project.budget === null
                ? null
                : Number(project.budget)
              : null,
            committedCost: canViewBudget ? planned.cost : 0,
            actualCost: canViewBudget ? actual.cost : 0,
            overloadedMemberCount: overloadedCount,
            totalMemberCount: members.length,
            avgUtilizationPct,
            predictedRiskScore: canViewBudget
              ? predictionMap.get(pid) ?? null
              : null,
            riskScoreScale: '0-100',
          })

          const safeHealthReasons = canViewBudget
            ? health.reasons
            : [
                ...health.reasons.filter(
                  (reason) =>
                    !/budget|cost|spend|financial|burn|overrun/i.test(reason),
                ),
                'Financial health details restricted',
              ]

          return {
            ...project,
            planned_hours: planned.hours,
            actual_hours: actual.hours,
            committed_cost: canViewBudget ? planned.cost : null,
            actual_cost: canViewBudget ? actual.cost : null,
            health_status: health.status,
            health_score: canViewBudget
              ? health.compositeScore
              : null,
            health_reasons: safeHealthReasons.join('; '),
          }
        })

        const snapshot = {
          report_type: input.report_type,
          period_start: input.period_start,
          period_end: input.period_end,
          projects: enrichedProjects,
          demand_ranking: rankedRequests,
          budget_changes: budgetChanges.rows,
          capacity: capacity.rows[0],
          note: canViewBudget
            ? 'Includes unified Portfolio Health status (Green/Amber/Red), composite health score, and monetary cost computed from employee hourly rates.'
            : 'Includes project and capacity information. Financial details and cost-based risk information are restricted.',
        }

        const saved = await pool.query(
          `INSERT INTO generated_reports
             (
               tenant_id,
               report_type,
               scope_project_id,
               period_start,
               period_end,
               output_format,
               snapshot,
               generated_by
             )
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
           RETURNING id, created_at`,
          [
            user.tenantId,
            input.report_type,
            input.scope_project_id ?? null,
            input.period_start,
            input.period_end,
            input.output_format,
            JSON.stringify(snapshot),
            user.id,
          ],
        )

        return NextResponse.json(
          {
            success: true,
            report: {
              id: String(saved.rows[0].id),
              created_at: saved.rows[0].created_at,
              snapshot,
            },
          },
          { status: 201 },
        )
      } catch (error) {
        unstable_rethrow(error)
        console.error('Reports POST error:', error)

        return NextResponse.json(
          { success: false, message: 'Failed to generate report' },
          { status: 500 },
        )
      }
    })
  })
}
