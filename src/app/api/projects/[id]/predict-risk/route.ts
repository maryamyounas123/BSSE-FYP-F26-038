
import { withRequestTenant, getAuthUser } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { hasPermission } from '@/lib/permissions'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { getCapacitySnapshots } from '@/lib/capacity'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

async function handlePredictRisk(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
  persist: boolean,
) {
  return withRequestTenant(request, async () => {
    const authError = await authorizeApiRequest(
      request,
      persist ? 'projects.manage' : 'projects.view',
    )
    if (authError) return authError

    try {
      const user = await getAuthUser(request)

      if (!user) {
        return NextResponse.json(
          { message: 'Authentication required' },
          { status: 401 },
        )
      }

      const { id } = await context.params
      const projectId = Number(id)

      if (!Number.isInteger(projectId) || projectId <= 0) {
        return NextResponse.json(
          { message: 'Invalid project ID' },
          { status: 400 },
        )
      }

      return await runWithTenantDbContext(user.tenantId, async () => {
        const projRes = await pool.query(
          `SELECT p.id, p.name, p.status,
                  TO_CHAR(p.end_date, 'YYYY-MM-DD') AS end_date,
                  p.budget,
                  (p.budget IS NOT NULL AND p.budget > 0) AS budget_known,
                  CASE WHEN p.end_date IS NOT NULL THEN (p.end_date - CURRENT_DATE) ELSE 45 END AS days_remaining,
                  COALESCE(a.allocated_hours, 0) AS allocated_hours,
                  COALESCE(a.committed_cost, 0) AS committed_cost
           FROM projects p
           LEFT JOIN LATERAL (
             SELECT
               SUM(al.allocation_hours) AS allocated_hours,
               SUM(al.allocation_hours * COALESCE(e.hourly_rate, 0)) AS committed_cost
             FROM allocations al
             LEFT JOIN employees e
               ON e.id = al.employee_id
              AND e.tenant_id = al.tenant_id
             WHERE al.tenant_id = p.tenant_id
               AND al.project_id = p.id
           ) a ON TRUE
           WHERE p.tenant_id = $1
             AND p.id = $2
             AND (
               $3::boolean = true
               OR EXISTS (
                 SELECT 1
                 FROM project_managers pm
                 WHERE pm.tenant_id = p.tenant_id
                   AND pm.project_id = p.id
                   AND pm.user_id = $4
               )
               OR EXISTS (
                 SELECT 1
                 FROM allocations own
                 WHERE own.tenant_id = p.tenant_id
                   AND own.project_id = p.id
                   AND own.employee_id = $5
               )
             )`,
          [
            user.tenantId,
            projectId,
            user.role === 'Admin' ||
              user.role === 'Portfolio Manager' ||
              user.role === 'Finance Manager',
            user.id,
            user.employeeId ?? -1,
          ],
        )

        const project = projRes.rows[0]

        if (!project) {
          return NextResponse.json(
            { message: 'Project not found or access denied' },
            { status: 404 },
          )
        }

        const budgetKnown = Boolean(project.budget_known)
        const numericBudget =
          project.budget === null ? 0 : Number(project.budget)

        let actualHours = 0
        let actualCost = 0

        try {
          const teCheck = await pool.query(
            `SELECT COALESCE(
               to_regclass('public.weekly_time_entries')::text,
               to_regclass('public.time_entries')::text
             ) AS tbl`,
          )

          const tblName = teCheck.rows[0]?.tbl

          if (tblName) {
            const teRes = await pool.query(
              `SELECT COALESCE(SUM(te.hours), 0) AS hrs,
                      COALESCE(SUM(te.hours * COALESCE(e.hourly_rate, 0)), 0) AS cost
               FROM ${tblName} te
               LEFT JOIN employees e
                 ON e.id = te.employee_id
                AND e.tenant_id = te.tenant_id
               WHERE te.tenant_id = $1
                 AND te.project_id = $2`,
              [user.tenantId, projectId],
            )

            actualHours = Number(teRes.rows[0]?.hrs ?? 0)
            actualCost = Number(teRes.rows[0]?.cost ?? 0)
          }
        } catch {
          // Fallback
        }

        let overdueDemandCount = 0

        try {
          const reqRes = await pool.query(
            `SELECT COUNT(*)::int AS cnt
             FROM team_requirements
             WHERE tenant_id = $1
               AND project_id = $2
               AND COALESCE(status, 'open') NOT IN ('fulfilled', 'closed', 'cancelled')
               AND start_date IS NOT NULL
               AND start_date < CURRENT_DATE`,
            [user.tenantId, projectId],
          )

          overdueDemandCount = Number(reqRes.rows[0]?.cnt ?? 0)
        } catch {
          // Fallback
        }

        const memberRes = await pool.query(
          `SELECT DISTINCT employee_id
           FROM allocations
           WHERE tenant_id = $1
             AND project_id = $2`,
          [user.tenantId, projectId],
        )

        const memberIds = memberRes.rows.map((r) => Number(r.employee_id))

        const weekRes = await pool.query(
          `SELECT TO_CHAR(date_trunc('week', CURRENT_DATE)::date, 'YYYY-MM-DD') AS week_start`,
        )

        const weekStart = String(weekRes.rows[0].week_start)

        const snapshots =
          memberIds.length > 0
            ? await getCapacitySnapshots(
                pool,
                user.tenantId,
                [weekStart],
                memberIds,
              )
            : []

        const overloadedCount = snapshots.filter(
          (s) => s.overallocated_hours > 0,
        ).length

        const avgUtilizationPct =
          snapshots.length > 0
            ? snapshots.reduce(
                (acc, s) =>
                  acc +
                  (s.effective_capacity > 0
                    ? (s.booked_hours / s.effective_capacity) * 100
                    : 0),
                0,
              ) / snapshots.length
            : 0

        let historicalSnapshots: Array<Record<string, unknown>> = []

        try {
          const histRes = await pool.query(
            `SELECT project_id, utilisation_pct, overload_weeks, budget_burn_ratio,
                    scope_changes, overdue_demand_count, hours_burn_ratio,
                    schedule_pressure, delayed_outcome, cost_overrun_pct
             FROM public.project_snapshot
             WHERE tenant_id = $1
             ORDER BY snapshot_date DESC
             LIMIT 500`,
            [user.tenantId],
          )

          historicalSnapshots = histRes.rows.map((r) => ({
            project_id: Number(r.project_id ?? 0),
            utilisation_pct: Number(r.utilisation_pct ?? 0),
            overload_weeks: Number(r.overload_weeks ?? 0),
            budget_burn_ratio:
              r.budget_burn_ratio !== null &&
              r.budget_burn_ratio !== undefined
                ? Number(r.budget_burn_ratio)
                : null,
            scope_changes: Number(r.scope_changes ?? 0),
            overdue_demand_count: Number(
              r.overdue_demand_count ?? r.scope_changes ?? 0,
            ),
            hours_burn_ratio:
              r.hours_burn_ratio !== null &&
              r.hours_burn_ratio !== undefined
                ? Number(r.hours_burn_ratio)
                : null,
            schedule_pressure: Number(r.schedule_pressure ?? 0),
            delayed_outcome:
              r.delayed_outcome === null ||
              r.delayed_outcome === undefined
                ? null
                : Boolean(r.delayed_outcome),
            cost_overrun_pct:
              r.cost_overrun_pct !== null &&
              r.cost_overrun_pct !== undefined
                ? Number(r.cost_overrun_pct)
                : null,
          }))
        } catch {
          // Non-blocking fallback
        }

        const payload = {
          project_id: projectId,
          project_name: String(project.name),
          budget: numericBudget,
          budget_known: budgetKnown,
          committed_cost: Number(project.committed_cost ?? 0),
          actual_cost: actualCost,
          allocated_hours: Number(project.allocated_hours ?? 0),
          actual_hours: actualHours,
          member_count: memberIds.length,
          overloaded_member_count: overloadedCount,
          avg_utilization_pct: Number(avgUtilizationPct.toFixed(1)),
          overdue_demand_count: overdueDemandCount,
          days_remaining: Number(project.days_remaining ?? 45),
          historical_snapshots: historicalSnapshots,
        }

        const solverUrl = (
          process.env.SOLVER_URL || 'http://127.0.0.1:8000'
        ).replace(/\/+$/, '')

        const solverKey = (process.env.SOLVER_API_KEY || '').trim()

        let prediction: {
          project_id: number
          end_date?: string | null
          days_remaining?: number
          budget_known?: boolean
          cold_start_active?: boolean
          risk_score: number
          delay_probability: number
          cost_overrun_probability: number | null
          projected_final_cost: number | null
          risk_band: string
          top_drivers: Array<{
            factor: string
            impact_pct: number
            detail: string
          }>
          model_card: Record<string, unknown>
        } | null = null

        let modelSource = 'calibrated_baseline'

        try {
          const mlRes = await fetch(`${solverUrl}/predict/risk`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(solverKey ? { 'X-API-Key': solverKey } : {}),
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(4500),
          })

          if (mlRes.ok) {
            prediction = await mlRes.json()
            modelSource = String(
              (prediction as Record<string, unknown>)?.model_source ??
                'calibrated_baseline',
            )
          }
        } catch {
          // Fallback if solver-service is offline
        }

        if (!prediction) {
          modelSource = 'fallback'

          const effectiveSpend = Math.max(
            payload.committed_cost,
            payload.actual_cost,
          )

          const burnRatio =
            budgetKnown && numericBudget > 0
              ? effectiveSpend / numericBudget
              : 0.6

          const overloadRatio =
            payload.member_count > 0
              ? payload.overloaded_member_count / payload.member_count
              : 0

          const logSignal =
            100 /
            (1 +
              Math.exp(
                -1.15 * (Math.log1p(burnRatio) - 0.85),
              ))

          const overrunProb = budgetKnown
            ? Math.min(
                96,
                Math.max(
                  10,
                  Number((logSignal + overloadRatio * 8).toFixed(1)),
                ),
              )
            : null

          const delayProb = Math.min(
            95,
            Math.max(
              10,
              Number(
                (
                  overloadRatio * 48 +
                  payload.overdue_demand_count * 16 +
                  (payload.days_remaining < 0
                    ? 45
                    : Math.max(6, (180 - payload.days_remaining) / 10))
                ).toFixed(1),
              ),
            ),
          )

          const riskScore = Number(
            (
              overrunProb === null
                ? delayProb
                : (delayProb + overrunProb) / 2
            ).toFixed(1),
          )

          prediction = {
            project_id: projectId,
            cold_start_active: true,
            risk_score: riskScore,
            delay_probability: delayProb,
            cost_overrun_probability: overrunProb,
            projected_final_cost: budgetKnown
              ? Math.max(effectiveSpend, numericBudget)
              : effectiveSpend,
            risk_band:
              riskScore >= 65
                ? 'High'
                : riskScore >= 35
                  ? 'Medium'
                  : 'Low',
            top_drivers: [
              {
                factor: 'Budget & Committed Spend Burn',
                impact_pct: 48.0,
                detail: budgetKnown
                  ? `Committed/actual spend is PKR ${effectiveSpend.toLocaleString()} vs PKR ${numericBudget.toLocaleString()} budget.`
                  : `Baseline budget not configured (unknown budget); committed/actual spend is PKR ${effectiveSpend.toLocaleString()}.`,
              },
              {
                factor: 'Team Capacity Overload',
                impact_pct: 34.0,
                detail: `${payload.overloaded_member_count} of ${payload.member_count} assigned members exceed available weekly capacity.`,
              },
              {
                factor: 'Schedule & Staffing Readiness',
                impact_pct: 18.0,
                detail: `${payload.overdue_demand_count} overdue staffing requirement(s) and ${payload.days_remaining} days remaining.`,
              },
            ],
            model_card: {
              model_name: 'PortfolioIQ Calibrated Risk Fallback',
              version: 'fallback-v3.0',
              algorithms: ['Log-Sigmoid Calibrated Scoring'],
              metrics: {
                precision: null,
                recall: null,
                roc_auc: null,
                brier_score: null,
                mae_cost_multiplier: null,
                training_rows: 0,
                quality_gate_passed: false,
                cold_start_active: true,
                training_source:
                  'deterministic_fallback (start solver-service for GradientBoosting ML)',
              },
              limitations:
                'Advisory decision-support only; requires PM review before re-baselining budgets.',
            },
          }
        }

        prediction.end_date = project.end_date ?? null
        prediction.days_remaining = Number(project.days_remaining ?? 45)
        prediction.budget_known = budgetKnown

        const metrics = (prediction.model_card?.metrics ?? {}) as Record<
          string,
          unknown
        >

        const coldStartActive = Boolean(
          prediction.cold_start_active ??
            metrics.cold_start_active ??
            modelSource !== 'tenant_ml',
        )

        const brierScore =
          metrics.brier_score !== null &&
          metrics.brier_score !== undefined &&
          Number.isFinite(Number(metrics.brier_score))
            ? Number(metrics.brier_score)
            : null

        // Enforce budget permission and project-level assignment for Project Managers.
        const hasBudgetPermission = await hasPermission(user, 'budget.view')
        let canViewBudget = hasBudgetPermission

        if (user.role === 'Project Manager') {
          const pmCheck = await pool.query(
            `SELECT 1
             FROM project_managers
             WHERE tenant_id = $1
               AND project_id = $2
               AND user_id = $3`,
            [user.tenantId, projectId, user.id],
          )

          canViewBudget =
            hasBudgetPermission && (pmCheck.rowCount ?? 0) > 0
        }

        let didPersist = false

        if (persist) {
          try {
            const effectiveSpend = Math.max(
              payload.committed_cost,
              payload.actual_cost,
            )

            const burnRatio =
              budgetKnown && numericBudget > 0
                ? Number((effectiveSpend / numericBudget).toFixed(4))
                : null

            const hoursBurnRatio =
              payload.allocated_hours > 0
                ? Number(
                    (
                      payload.actual_hours / payload.allocated_hours
                    ).toFixed(4),
                  )
                : null

            // Only record realized outcomes on completed projects to avoid target leakage from current telemetry.
            const isCompleted = project.status === 'completed'

            const realizedDelayedOutcome = isCompleted
              ? Number(project.days_remaining ?? 0) < 0
              : null

            const realizedOverrunPct =
              isCompleted && budgetKnown && numericBudget > 0
                ? Number(
                    (
                      ((effectiveSpend - numericBudget) / numericBudget) *
                      100
                    ).toFixed(2),
                  )
                : null

            const schedPressure =
              payload.days_remaining < 0
                ? 1
                : Number(
                    Math.max(
                      0,
                      Math.min(1, (90 - payload.days_remaining) / 90),
                    ).toFixed(4),
                  )

            const overloadWeeks = Number(
              payload.overloaded_member_count ?? 0,
            )

            const scopeChanges = 0

            await pool.query(
              `INSERT INTO public.project_snapshot (
                 tenant_id, project_id, snapshot_date, utilisation_pct, overload_weeks,
                 budget_burn_ratio, scope_changes, overdue_demand_count, hours_burn_ratio,
                 schedule_pressure, delayed_outcome, cost_overrun_pct
               )
               VALUES ($1, $2, CURRENT_DATE, $3, $4, $5, $6, $7, $8, $9, $10, $11)
               ON CONFLICT (tenant_id, project_id, snapshot_date)
               DO UPDATE SET
                 utilisation_pct = EXCLUDED.utilisation_pct,
                 overload_weeks = EXCLUDED.overload_weeks,
                 budget_burn_ratio = EXCLUDED.budget_burn_ratio,
                 scope_changes = EXCLUDED.scope_changes,
                 overdue_demand_count = EXCLUDED.overdue_demand_count,
                 hours_burn_ratio = EXCLUDED.hours_burn_ratio,
                 schedule_pressure = EXCLUDED.schedule_pressure,
                 delayed_outcome = COALESCE(EXCLUDED.delayed_outcome, public.project_snapshot.delayed_outcome),
                 cost_overrun_pct = COALESCE(EXCLUDED.cost_overrun_pct, public.project_snapshot.cost_overrun_pct)`,
              [
                user.tenantId,
                projectId,
                payload.avg_utilization_pct,
                overloadWeeks,
                burnRatio,
                scopeChanges,
                payload.overdue_demand_count,
                hoursBurnRatio,
                schedPressure,
                realizedDelayedOutcome,
                realizedOverrunPct,
              ],
            )

            let modelVersionId: number | null = null

            if (modelSource === 'tenant_ml') {
              const verStr = String(
                prediction.model_card?.version ?? 'gb-v3.2',
              )

              const trainRows = Number(metrics.training_rows ?? 0)

              const existingMv = await pool.query(
                `SELECT id
                 FROM public.model_version
                 WHERE tenant_id = $1
                   AND version = $2
                   AND training_rows = $3
                 ORDER BY id DESC
                 LIMIT 1`,
                [user.tenantId, verStr, trainRows],
              )

              if ((existingMv.rowCount ?? 0) > 0) {
                modelVersionId = Number(existingMv.rows[0].id)
              } else {
                const mvRes = await pool.query(
                  `INSERT INTO public.model_version (
                     tenant_id, model_name, version, precision_score, recall_score,
                     roc_auc, brier_score, mae_cost, training_rows, feature_names
                   )
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
                   RETURNING id`,
                  [
                    user.tenantId,
                    String(
                      prediction.model_card?.model_name ??
                        'PortfolioIQ GradientBoost Risk Ensemble',
                    ),
                    verStr,
                    metrics.precision ?? null,
                    metrics.recall ?? null,
                    metrics.roc_auc ?? null,
                    brierScore,
                    metrics.mae_cost_multiplier ?? null,
                    trainRows,
                    JSON.stringify(
                      prediction.model_card?.features_used ?? [],
                    ),
                  ],
                )

                modelVersionId = Number(mvRes.rows[0]?.id ?? null)
              }
            }

            const riskLevel =
              prediction.risk_band === 'High' ||
              prediction.risk_band === 'Medium' ||
              prediction.risk_band === 'Low'
                ? prediction.risk_band
                : 'Low'

            await pool.query(
              `INSERT INTO public.prediction_result (
                 tenant_id, project_id, model_version_id, risk_score, risk_level,
                 overrun_probability, projected_final_cost, delay_probability,
                 cost_overrun_probability, risk_band, model_version, top_drivers,
                 model_source, cold_start_active, brier_score
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15)`,
              [
                user.tenantId,
                projectId,
                modelVersionId,
                prediction.risk_score,
                riskLevel,
                prediction.cost_overrun_probability === null
                  ? null
                  : Number(
                      (
                        prediction.cost_overrun_probability / 100
                      ).toFixed(4),
                    ),
                prediction.projected_final_cost ?? 0,
                prediction.delay_probability,
                prediction.cost_overrun_probability,
                riskLevel,
                String(prediction.model_card?.version ?? 'gb-v3.2'),
                JSON.stringify(prediction.top_drivers),
                modelSource,
                coldStartActive,
                brierScore,
              ],
            )

            didPersist = true
          } catch (persistErr) {
            console.error('Prediction persistence error:', persistErr)
          }
        }

        // Remove financial information from responses without budget.view.
        if (!canViewBudget) {
          // Combined risk score includes financial risk, so expose delay-only risk.
          prediction.risk_score = Number(
            prediction.delay_probability.toFixed(1),
          )

          prediction.risk_band =
            prediction.risk_score >= 65
              ? 'High'
              : prediction.risk_score >= 35
                ? 'Medium'
                : 'Low'

          prediction.budget_known = undefined
          prediction.projected_final_cost = null
          prediction.cost_overrun_probability = null

          prediction.top_drivers = prediction.top_drivers.filter(
            (d) =>
              !/budget|cost|spend|financial|burn|overrun/i.test(
                `${d.factor} ${d.detail}`,
              ),
          )

          const currentMetrics = prediction.model_card.metrics

          if (
            currentMetrics &&
            typeof currentMetrics === 'object' &&
            !Array.isArray(currentMetrics)
          ) {
            prediction.model_card = {
              ...prediction.model_card,
              metrics: {
                ...(currentMetrics as Record<string, unknown>),
                mae_cost_multiplier: null,
              },
            }
          }
        }

        return NextResponse.json({
          success: true,
          persisted: didPersist,
          predictedAt: new Date().toISOString(),
          modelSource,
          coldStartActive,
          brierScore,
          budgetKnown: canViewBudget ? budgetKnown : null,
          prediction,
        })
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Predict risk error:', error)

      return NextResponse.json(
        { message: 'Failed to generate risk prediction' },
        { status: 500 },
      )
    }
  })
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return handlePredictRisk(request, context, false)
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return handlePredictRisk(request, context, true)
}
