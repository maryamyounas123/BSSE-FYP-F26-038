
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, isManager } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { getCapacitySnapshots } from '@/lib/capacity'
import { getAssignedEmployeeIds } from '@/lib/project-access'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { evaluateProjectHealth } from '@/lib/health-model'

async function computePortfolioDashboard(request: NextRequest, persistSnapshot: boolean) {
  const user = await getAuthUser(request)

  if (!user) {
    return NextResponse.json(
      { message: 'Authentication required' },
      { status: 401 },
    )
  }

  return await runWithTenantDbContext(user.tenantId, async () => {
    const canViewBudget = await hasPermission(user, 'budget.view')

    const manager =
      isManager(user.role) ||
      await hasPermission(user, 'projects.manage') ||
      await hasPermission(user, 'people.manage') ||
      canViewBudget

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
              CASE WHEN $6::boolean THEN COALESCE(p.budget, 0) ELSE NULL END AS budget,
              COALESCE(a.allocated_hours, 0) AS allocated_hours,
              CASE WHEN $6::boolean THEN COALESCE(a.committed_cost, 0) ELSE NULL END AS committed_cost,
              COALESCE(a.member_count, 0) AS member_count
       FROM projects p
       LEFT JOIN LATERAL (
         SELECT
           SUM(al.allocation_hours) AS allocated_hours,
           CASE
             WHEN $6::boolean
             THEN SUM(al.allocation_hours * COALESCE(e.hourly_rate, 0))
             ELSE NULL
           END AS committed_cost,
           COUNT(DISTINCT al.employee_id) AS member_count
         FROM allocations al
         LEFT JOIN employees e ON e.id = al.employee_id AND e.tenant_id = al.tenant_id
         WHERE al.tenant_id = p.tenant_id
           AND al.project_id = p.id
           AND ($2::boolean OR al.employee_id = $3)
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
        canViewBudget,
      ],
    )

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
          const actualRows = await pool.query(
            `SELECT te.project_id,
                    SUM(COALESCE(te.hours, 0) * COALESCE(e.hourly_rate, 0)) AS actual_cost
             FROM ${tblName} te
             LEFT JOIN employees e ON e.id = te.employee_id AND e.tenant_id = te.tenant_id
             WHERE te.tenant_id = $1
             GROUP BY te.project_id`,
            [user.tenantId],
          )

          for (const r of actualRows.rows) {
            actualCostMap.set(Number(r.project_id), Number(r.actual_cost ?? 0))
          }
        }
      } catch {
        // Fallback to committed_cost if time entry schema differs
      }
    }

    const overdueDemandMap = new Map<number, number>()

    try {
      const reqCheck = await pool.query(
        `SELECT to_regclass('public.team_requirements') AS tbl`,
      )

      if (reqCheck.rows[0]?.tbl) {
        const reqRows = await pool.query(
          `SELECT project_id, COUNT(*)::int AS overdue_count
           FROM team_requirements
           WHERE tenant_id = $1
             AND COALESCE(status, 'open') NOT IN ('fulfilled', 'closed', 'cancelled')
             AND start_date IS NOT NULL
             AND start_date < CURRENT_DATE
           GROUP BY project_id`,
          [user.tenantId],
        )

        for (const r of reqRows.rows) {
          overdueDemandMap.set(Number(r.project_id), Number(r.overdue_count ?? 0))
        }
      }
    } catch {
      // Non-blocking fallback
    }

    const weekResult = await pool.query(
      `SELECT TO_CHAR(
         date_trunc('week', CURRENT_DATE)::date,
         'YYYY-MM-DD'
       ) AS week_start,
       TO_CHAR(CURRENT_DATE, 'YYYY-MM-DD') AS today_date`,
    )

    const weekStart = String(weekResult.rows[0].week_start)
    const todayDate = String(weekResult.rows[0].today_date)

    const capacitySnapshots = await getCapacitySnapshots(
      pool,
      user.tenantId,
      [weekStart],
      manager
        ? assignedEmployeeIds ?? undefined
        : [user.employeeId!],
    )

    const overloadedEmployeeSet = new Set(
      capacitySnapshots
        .filter((row) => row.overallocated_hours > 0)
        .map((row) => row.employee_id),
    )

    const projectMembersRes = await pool.query(
      `SELECT DISTINCT project_id, employee_id
       FROM allocations
       WHERE tenant_id = $1`,
      [user.tenantId],
    )

    const projectMembersMap = new Map<number, number[]>()

    for (const row of projectMembersRes.rows) {
      const pid = Number(row.project_id)
      const eid = Number(row.employee_id)
      const list = projectMembersMap.get(pid) ?? []
      list.push(eid)
      projectMembersMap.set(pid, list)
    }

    const predictionMap = new Map<
      number,
      { riskScore: number; coldStartActive: boolean; brierScore: number | null }
    >()

    if (canViewBudget) {
      try {
        const predCheck = await pool.query(
          `SELECT to_regclass('public.prediction_result') AS tbl`,
        )

        if (predCheck.rows[0]?.tbl) {
          const predRows = await pool.query(
            `SELECT DISTINCT ON (project_id)
                    project_id, risk_score, cold_start_active, brier_score
             FROM prediction_result
             WHERE tenant_id = $1
             ORDER BY project_id, created_at DESC`,
            [user.tenantId],
          )

          for (const pr of predRows.rows) {
            predictionMap.set(Number(pr.project_id), {
              riskScore: Number(pr.risk_score),
              coldStartActive: Boolean(pr.cold_start_active),
              brierScore:
                pr.brier_score !== null && pr.brier_score !== undefined
                  ? Number(pr.brier_score)
                  : null,
            })
          }
        }
      } catch {
        // Ignore if C5 table is not yet populated
      }
    }

    const rawProjects = projectResult.rows
    const healthCounts: Record<string, number> = {
      green: 0,
      amber: 0,
      red: 0,
      unknown: 0,
    }

    const enrichedProjects = rawProjects.map((project) => {
      const pid = Number(project.id)
      const members = projectMembersMap.get(pid) ?? []
      const overloadedCount = members.filter((eid) =>
        overloadedEmployeeSet.has(eid),
      ).length

      const memberSnapshots = capacitySnapshots.filter((s) =>
        members.includes(s.employee_id),
      )

      const avgUtilization =
        memberSnapshots.length > 0
          ? memberSnapshots.reduce(
              (acc, s) =>
                acc +
                (s.effective_capacity > 0
                  ? (s.booked_hours / s.effective_capacity) * 100
                  : 0),
              0,
            ) / memberSnapshots.length
          : 0

      const committedCost = canViewBudget
        ? Number(project.committed_cost ?? 0)
        : 0

      const actualCost = canViewBudget
        ? actualCostMap.get(pid) ?? 0
        : 0

      const predMeta = canViewBudget
        ? predictionMap.get(pid) ?? null
        : null

      const health = evaluateProjectHealth({
        projectId: pid,
        projectName: String(project.name),
        budgetTotal: canViewBudget
          ? Number(project.budget ?? 0)
          : null,
        committedCost,
        actualCost,
        overloadedMemberCount: overloadedCount,
        totalMemberCount: members.length,
        avgUtilizationPct: avgUtilization,
        predictedRiskScore: predMeta ? predMeta.riskScore : null,
        riskScoreScale: '0-100',
        overdueDemandCount: overdueDemandMap.get(pid) ?? 0,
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
                (reason) => !/budget|cost|spend|financial|burn/i.test(reason),
              ),
              'Financial health details restricted',
            ],
          }

      healthCounts[safeHealth.status] += 1

      return {
        ...project,
        committed_cost: canViewBudget ? committedCost : null,
        actual_cost: canViewBudget ? actualCost : null,
        predictionMeta: predMeta,
        health: safeHealth,
      }
    })

    const shouldPersistSnapshot = persistSnapshot && canViewBudget

    let snapshotActuallyPersisted = false

    if (shouldPersistSnapshot && enrichedProjects.length > 0) {
      try {
        const projectIds = enrichedProjects.map((p) => Number(p.id))
        const statusesArr = enrichedProjects.map((p) => p.health.status)
        const compArr = enrichedProjects.map((p) => p.health.compositeScore)
        const capArr = enrichedProjects.map((p) => p.health.capacityScore)
        const costArr = enrichedProjects.map((p) => p.health.costScore)
        const riskArr = enrichedProjects.map((p) => p.health.riskScore)
        const varArr = enrichedProjects.map((p) => p.health.costVariancePct ?? null)
        const reasonArr = enrichedProjects.map((p) => p.health.reasons.join('; '))
        const budgetStatusArr = enrichedProjects.map((p) => p.health.budgetStatus)

        await pool.query(
          `INSERT INTO public.project_health_snapshot (
             tenant_id, project_id, snapshot_date, health_status,
             composite_score, capacity_score, cost_score, risk_score,
             budget_status, cost_variance_pct, summary_reason
           )
           SELECT
             $1, u.project_id, $2::date, u.health_status,
             u.composite_score, u.capacity_score, u.cost_score, u.risk_score,
             u.budget_status, u.cost_variance_pct, u.summary_reason
           FROM unnest(
             $3::int[], $4::text[], $5::numeric[], $6::numeric[],
             $7::numeric[], $8::numeric[], $9::text[], $10::numeric[], $11::text[]
           ) AS u(
             project_id, health_status, composite_score, capacity_score,
             cost_score, risk_score, budget_status, cost_variance_pct, summary_reason
           )
           ON CONFLICT (tenant_id, project_id, snapshot_date)
           DO UPDATE SET
             health_status = EXCLUDED.health_status,
             composite_score = EXCLUDED.composite_score,
             capacity_score = EXCLUDED.capacity_score,
             cost_score = EXCLUDED.cost_score,
             risk_score = EXCLUDED.risk_score,
             budget_status = EXCLUDED.budget_status,
             cost_variance_pct = EXCLUDED.cost_variance_pct,
             summary_reason = EXCLUDED.summary_reason`,
          [
            user.tenantId,
            todayDate,
            projectIds,
            statusesArr,
            compArr,
            capArr,
            costArr,
            riskArr,
            budgetStatusArr,
            varArr,
            reasonArr,
          ],
        )
        snapshotActuallyPersisted = true
      } catch (snapErr) {
        console.error('Snapshot batch insert error (migration 202612030001 may be pending):', snapErr)
      }
    }

    let trend: Array<{
      date: string
      green: number
      amber: number
      red: number
      unknown: number
      avg_score: number
    }> = []

    if (canViewBudget) {
      try {
        const trendRes = await pool.query(
          `SELECT
             TO_CHAR(snapshot_date, 'YYYY-MM-DD') AS date,
             COUNT(*) FILTER (WHERE health_status = 'green')::int AS green,
             COUNT(*) FILTER (WHERE health_status = 'amber')::int AS amber,
             COUNT(*) FILTER (WHERE health_status = 'red')::int AS red,
             COUNT(*) FILTER (WHERE health_status = 'unknown')::int AS unknown,
             ROUND(AVG(composite_score), 1) AS avg_score
           FROM public.project_health_snapshot
           WHERE tenant_id = $1
             AND snapshot_date >= ($2::date - INTERVAL '14 days')
           GROUP BY snapshot_date
           ORDER BY snapshot_date ASC`,
          [user.tenantId, todayDate],
        )

        trend = trendRes.rows.map((r) => ({
          date: String(r.date),
          green: Number(r.green ?? 0),
          amber: Number(r.amber ?? 0),
          red: Number(r.red ?? 0),
          unknown: Number(r.unknown ?? 0),
          avg_score: Number(r.avg_score ?? 0),
        }))
      } catch (trendErr) {
        console.error('Trend query error:', trendErr)
        trend = []
      }
    }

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
      available_capacity: capacitySnapshots.reduce(
        (total, row) => total + row.effective_capacity,
        0,
      ),
      overloaded_people: overloadedEmployeeSet.size,
    }

    const statuses = enrichedProjects.reduce<Record<string, number>>(
      (counts, project) => {
        const status = String(project.status ?? 'planning')
        counts[status] = (counts[status] ?? 0) + 1
        return counts
      },
      {},
    )

    const availableCapacity = Number(capacity.available_capacity)
    const allocatedHours = Number(capacity.allocated_hours)

    const trackedBudgetProjects = canViewBudget
      ? enrichedProjects.filter((p) => Number(p.budget ?? 0) > 0)
      : []

    const plannedBudget = canViewBudget
      ? trackedBudgetProjects.reduce(
          (total, p) => total + Number(p.budget ?? 0),
          0,
        )
      : null

    const totalCommittedCost = canViewBudget
      ? enrichedProjects.reduce(
          (total, p) => total + Number(p.committed_cost ?? 0),
          0,
        )
      : null

    const totalActualCost = canViewBudget
      ? enrichedProjects.reduce(
          (total, p) => total + Number(p.actual_cost ?? 0),
          0,
        )
      : null

    const portfolioCostVariancePct =
      canViewBudget && plannedBudget !== null && plannedBudget > 0
        ? Number(
            (
              ((Math.max(totalActualCost ?? 0, totalCommittedCost ?? 0) -
                plannedBudget) /
                plannedBudget) *
              100
            ).toFixed(1),
          )
        : null

    const scoredProjects = enrichedProjects.filter(
      (p) => p.health.status !== 'unknown' && p.health.riskScore !== null,
    )

    const avgRiskScore =
      scoredProjects.length > 0
        ? Number(
            (
              scoredProjects.reduce(
                (acc, p) => acc + (100 - (p.health.riskScore ?? 0)),
                0,
              ) / scoredProjects.length
            ).toFixed(1),
          )
        : 0

    return NextResponse.json({
      success: true,
      snapshotPersisted: snapshotActuallyPersisted,
      tenantName: user.tenantName,
      tenantLogoUrl: user.tenantLogoUrl,
      view: {
        manager,
        budget: canViewBudget,
      },
      week_start: capacity.week_start,
      projects: enrichedProjects,
      healthCounts,
      trend,
      summary: {
        project_count: enrichedProjects.length,
        active_projects: statuses.active ?? 0,
        planning_projects: statuses.planning ?? 0,
        on_hold_projects: statuses['on-hold'] ?? 0,
        completed_projects: statuses.completed ?? 0,
        planned_budget: plannedBudget,
        committed_cost: totalCommittedCost,
        actual_cost: totalActualCost,
        cost_variance_pct: portfolioCostVariancePct,
        budget_status: canViewBudget
          ? trackedBudgetProjects.length > 0
            ? 'tracked'
            : 'unknown'
          : 'unknown',
        avg_risk_score: avgRiskScore,
        people_count: Number(capacity.people_count),
        weekly_capacity: Number(capacity.weekly_capacity),
        available_capacity: availableCapacity,
        allocated_hours: allocatedHours,
        utilization:
          availableCapacity > 0
            ? Number(((allocatedHours / availableCapacity) * 100).toFixed(1))
            : 0,
        overloaded_people: Number(capacity.overloaded_people),
      },
    })
  })
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'dashboard.view',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    try {
      return await computePortfolioDashboard(request, false)
    } catch (error) {
      unstable_rethrow(error)
      console.error('Dashboard GET error:', error)
      return NextResponse.json(
        { message: 'Failed to load dashboard data' },
        { status: 500 },
      )
    }
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    if (!hasSameOrigin(request)) {
      return NextResponse.json(
        { message: 'Invalid request origin' },
        { status: 403 },
      )
    }

    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'dashboard.view',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    try {
      return await computePortfolioDashboard(request, true)
    } catch (error) {
      unstable_rethrow(error)
      console.error('Dashboard POST snapshot error:', error)
      return NextResponse.json(
        { message: 'Failed to record portfolio health snapshot' },
        { status: 500 },
      )
    }
  })
}
