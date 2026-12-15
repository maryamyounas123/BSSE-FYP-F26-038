
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { getAssignedProjectIds } from '@/lib/project-access'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { getCapacitySnapshots } from '@/lib/capacity'
import { evaluateProjectHealth } from '@/lib/health-model'
import { logApiError } from '@/lib/api-error'

const projectSchema = z.object({
  name: z.string().trim().min(2).max(150),
  start_date: z.string().date().nullable().optional(),
  end_date: z.string().date().nullable().optional(),
  budget: z.number().nonnegative().nullable().optional(),
  status: z.enum(['planning', 'active', 'completed', 'on-hold']).default('planning'),
  manager_ids: z.array(z.number().int().positive()).optional(),
}).refine(
  (data) =>
    !data.start_date ||
    !data.end_date ||
    data.end_date >= data.start_date,
  {
    message: 'End date cannot be before start date',
    path: ['end_date'],
  },
)

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'projects.view')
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
        const canViewBudget = await hasPermission(user, 'budget.view')
        const assignedProjectIds = await getAssignedProjectIds(user)

        const result = await pool.query(
          `
          SELECT
            projects.id,
            projects.tenant_id,
            projects.name,
            projects.start_date,
            projects.end_date,
            CASE WHEN $3::boolean THEN projects.budget ELSE NULL END AS budget,
            projects.status,
            projects.created_at,
            COALESCE(allocation_totals.allocated_hours, 0) AS allocated_hours,
            CASE
              WHEN $3::boolean THEN COALESCE(allocation_totals.committed_cost, 0)
              ELSE NULL
            END AS committed_cost,
            COALESCE(allocation_totals.people_count, 0)::int AS people_count,
            COALESCE(pm_totals.manager_ids, '{}'::int[]) AS manager_ids,
            COALESCE(pm_totals.manager_names, '{}'::text[]) AS manager_names
          FROM projects
          LEFT JOIN LATERAL (
            SELECT
              SUM(a.allocation_hours) AS allocated_hours,
              CASE
                WHEN $3::boolean
                THEN SUM(a.allocation_hours * COALESCE(e.hourly_rate, 0))
                ELSE NULL
              END AS committed_cost,
              COUNT(DISTINCT a.employee_id) AS people_count
            FROM allocations a
            LEFT JOIN employees e
              ON e.id = a.employee_id
              AND e.tenant_id = a.tenant_id
            WHERE a.project_id = projects.id
              AND a.tenant_id = projects.tenant_id
          ) allocation_totals ON TRUE
          LEFT JOIN LATERAL (
            SELECT
              ARRAY_AGG(u.id ORDER BY u.name)::int[] AS manager_ids,
              ARRAY_AGG(u.name ORDER BY u.name)::text[] AS manager_names
            FROM project_managers pm
            JOIN users u
              ON u.id = pm.user_id
              AND u.tenant_id = pm.tenant_id
            WHERE pm.project_id = projects.id
              AND pm.tenant_id = projects.tenant_id
          ) pm_totals ON TRUE
          WHERE projects.tenant_id = $1
            AND ($2::integer[] IS NULL OR projects.id = ANY($2::integer[]))
          ORDER BY projects.id
          `,
          [user.tenantId, assignedProjectIds, canViewBudget],
        )

        const weekRes = await pool.query(
          `SELECT TO_CHAR(date_trunc('week', CURRENT_DATE)::date, 'YYYY-MM-DD') AS week_start`,
        )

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

        const actualCostMap = new Map<number, number>()

        if (canViewBudget) {
          try {
            const teCheck = await pool.query(
              `SELECT COALESCE(
                 to_regclass('public.weekly_time_entries')::text,
                 to_regclass('public.time_entries')::text
               ) AS tbl`,
            )
            const tblName = teCheck.rows[0]?.tbl
            if (tblName) {
              const actRes = await pool.query(
                `SELECT
                   t.project_id,
                   COALESCE(
                     SUM(t.hours * COALESCE(e.hourly_rate, 0)),
                     0
                   ) AS actual_cost
                 FROM ${tblName} t
                 LEFT JOIN employees e
                   ON e.id = t.employee_id
                   AND e.tenant_id = t.tenant_id
                 WHERE t.tenant_id = $1
                   AND t.status = 'approved'
                 GROUP BY t.project_id`,
                [user.tenantId],
              )

              for (const r of actRes.rows) {
                actualCostMap.set(
                  Number(r.project_id),
                  Number(r.actual_cost ?? 0),
                )
              }
            }
          } catch {
            // Non-blocking fallback
          }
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
            // Non-blocking fallback
          }
        }

        const enrichedProjects = result.rows.map((row) => {
          const pid = Number(row.id)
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

          const committedCost = canViewBudget
            ? Number(row.committed_cost ?? 0)
            : 0

          const actualCost = canViewBudget
            ? actualCostMap.get(pid) ?? 0
            : 0

          const predictedRiskScore = canViewBudget
            ? predictionMap.get(pid) ?? null
            : null

          const health = evaluateProjectHealth({
            projectId: pid,
            projectName: String(row.name),
            budgetTotal: canViewBudget
              ? row.budget === null
                ? null
                : Number(row.budget)
              : null,
            committedCost,
            actualCost,
            overloadedMemberCount: overloadedCount,
            totalMemberCount: members.length,
            avgUtilizationPct,
            predictedRiskScore,
            riskScoreScale: '0-100',
          })

          const safeHealth = canViewBudget
            ? health
            : {
                ...health,
                costScore: null,
                costVariancePct: null,
                budgetStatus: 'unknown' as const,
                reasons: [
                  ...health.reasons.filter(
                    (reason) =>
                      !/budget|cost|spend|financial|burn/i.test(reason),
                  ),
                  'Financial health details restricted',
                ],
              }

          return {
            ...row,
            committed_cost: canViewBudget ? committedCost : null,
            actual_cost: canViewBudget ? actualCost : null,
            predictionMeta: canViewBudget
              ? predictedRiskScore === null
                ? null
                : { riskScore: predictedRiskScore }
              : null,
            health: safeHealth,
          }
        })

        return NextResponse.json({
          success: true,
          count: enrichedProjects.length,
          projects: enrichedProjects,
        })
      })
    } catch (error) {
      unstable_rethrow(error)
      logApiError('Projects GET error:', error)

      return NextResponse.json(
        { success: false, message: 'Failed to fetch projects' },
        { status: 500 },
      )
    }
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'projects.manage',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json(
        { message: 'Invalid request origin' },
        { status: 403 },
      )
    }

    try {
      const user = await getAuthUser(request)

      if (!user) {
        return NextResponse.json(
          { message: 'Authentication required' },
          { status: 401 },
        )
      }

      const body = await request.json()
      const validation = projectSchema.safeParse(body)

      if (!validation.success) {
        return NextResponse.json(
          {
            success: false,
            message: 'Invalid project data',
            errors: validation.error.flatten(),
          },
          { status: 400 },
        )
      }

      const {
        name,
        start_date,
        end_date,
        budget,
        status,
        manager_ids,
      } = validation.data

      return await runWithTenantDbContext(user.tenantId, async () => {
        const canViewBudget = await hasPermission(user, 'budget.view')

        if (!canViewBudget && budget !== undefined && budget !== null) {
          return NextResponse.json(
            { message: 'Budget permission required to set a project budget' },
            { status: 403 },
          )
        }

        const client = await pool.connect()

        try {
          await client.query('BEGIN')

          const result = await client.query(
            `
            INSERT INTO projects (
              tenant_id, name, start_date, end_date, budget, status
            )
            VALUES ($1, $2, $3, $4, $5, $6)
            RETURNING
              id, tenant_id, name, start_date, end_date,
              budget, status, created_at
            `,
            [
              user.tenantId,
              name,
              start_date ?? null,
              end_date ?? null,
              canViewBudget ? budget ?? null : null,
              status,
            ],
          )

          const project = result.rows[0]

          const uniqueManagerIds = [...new Set(manager_ids ?? [])]

          if (
            user.role === 'Project Manager' &&
            !uniqueManagerIds.includes(user.id)
          ) {
            uniqueManagerIds.push(user.id)
          }

          if (uniqueManagerIds.length > 0) {
            await client.query(
              `INSERT INTO project_managers (tenant_id, project_id, user_id)
               SELECT $1, $2, u.id
               FROM users u
               WHERE u.tenant_id = $1
                 AND u.id = ANY($3::int[])
               ON CONFLICT DO NOTHING`,
              [user.tenantId, project.id, uniqueManagerIds],
            )
          }

          await writeAuditEvent(client, {
            tenantId: user.tenantId,
            actorId: user.id,
            action: 'project.created',
            entityType: 'project',
            entityId: project.id,
            metadata: {
              name,
              status,
              manager_ids: uniqueManagerIds,
            },
          })

          await client.query('COMMIT')

          return NextResponse.json(
            {
              success: true,
              message: 'Project created successfully',
              project,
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
      logApiError('Projects POST error:', error)

      return NextResponse.json(
        { success: false, message: 'Failed to create project' },
        { status: 500 },
      )
    }
  })
}
