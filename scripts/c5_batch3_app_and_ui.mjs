import fs from 'node:fs'

// 1. src/lib/health-model.ts (#8: default riskScoreScale to '0-100')
{
  const p = 'src/lib/health-model.ts'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace(
    /const scale = input\.riskScoreScale \?\? \(rawRisk > 0 && rawRisk < 1 \? '0-1' : '0-100'\)/g,
    "const scale = input.riskScoreScale ?? '0-100'",
  )
  code = code.replace(
    /input\.riskScoreScale === '0-1' \|\| \(input\.riskScoreScale === undefined && rawRisk > 0 && rawRisk < 1\)/g,
    "input.riskScoreScale === '0-1'",
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 2. src/app/api/projects/route.ts (#8: query real actualCost + pass riskScoreScale: '0-100')
{
  const p = 'src/app/api/projects/route.ts'
  let code = fs.readFileSync(p, 'utf8')
  const actualCostBlock = `      const actualCostMap = new Map<number, number>()
      try {
        const actRes = await pool.query(
          \`SELECT t.project_id, COALESCE(SUM(t.hours * COALESCE(e.hourly_rate, 0)), 0) AS actual_cost
           FROM timesheets t
           LEFT JOIN employees e ON e.id = t.employee_id AND e.tenant_id = t.tenant_id
           WHERE t.tenant_id = $1 AND t.status = 'approved'
           GROUP BY t.project_id\`,
          [user.tenantId],
        )
        for (const r of actRes.rows) {
          actualCostMap.set(Number(r.project_id), Number(r.actual_cost ?? 0))
        }
      } catch {
        // Non-blocking fallback
      }

      const predictionMap = new Map<number, number>()`
  if (!code.includes('actualCostMap')) {
    code = code.replace('      const predictionMap = new Map<number, number>()', actualCostBlock)
  }
  code = code.replace('actualCost: 0,', 'actualCost: actualCostMap.get(pid) ?? 0,')
  code = code.replace(
    'predictedRiskScore: predictionMap.get(pid) ?? null,',
    "predictedRiskScore: predictionMap.get(pid) ?? null,\n          riskScoreScale: '0-100',",
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 3. src/app/api/reports/route.ts (#8: pass riskScoreScale: '0-100')
{
  const p = 'src/app/api/reports/route.ts'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace(
    'predictedRiskScore: predictionMap.get(pid) ?? null,',
    "predictedRiskScore: predictionMap.get(pid) ?? null,\n          riskScoreScale: '0-100',",
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 4. src/app/api/dashboard/route.ts (#9: exclude 'unknown' from avgRiskScore + include unknown in trend)
{
  const p = 'src/app/api/dashboard/route.ts'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace(
    `    const avgRiskScore =
      enrichedProjects.length > 0
        ? Number(
            (
              enrichedProjects.reduce((acc, p) => acc + (100 - p.health.riskScore), 0) /
              enrichedProjects.length
            ).toFixed(1),
          )
        : 0`,
    `    const scoredProjects = enrichedProjects.filter((p) => p.health.status !== 'unknown')
    const avgRiskScore =
      scoredProjects.length > 0
        ? Number(
            (
              scoredProjects.reduce((acc, p) => acc + (100 - p.health.riskScore), 0) /
              scoredProjects.length
            ).toFixed(1),
          )
        : 0`,
  )
  code = code.replace(
    /COUNT\(\*\) FILTER \(WHERE health_status = 'red'\)::int AS red/g,
    "COUNT(*) FILTER (WHERE health_status = 'red')::int AS red,\n           COUNT(*) FILTER (WHERE health_status = 'unknown')::int AS unknown",
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 5. src/app/api/projects/[id]/predict-risk/route.ts (#2, #4, #10, #11)
{
  const p = 'src/app/api/projects/[id]/predict-risk/route.ts'
  let code = fs.readFileSync(p, 'utf8')

  // Integer project ID validation (#10)
  code = code.replace(
    'if (!Number.isFinite(projectId)) {',
    'if (!Number.isInteger(projectId) || projectId <= 0) {',
  )

  // Enforce projects.edit on POST (#10)
  code = code.replace(
    "const authError = await authorizeApiRequest(request, 'projects.view')",
    "const authError = await authorizeApiRequest(request, persist ? 'projects.edit' : 'projects.view')",
  )

  // Project-scoped financial access check (#10)
  code = code.replace(
    'const manager = isManager(user.role)',
    `const globalManager = isManager(user.role)`,
  )
  code = code.replace(/\$3::boolean = true/g, '$3::boolean = true')
  code = code.replace(/\[user\.tenantId, projectId, manager,/g, '[user.tenantId, projectId, globalManager,')

  // Replace persistence block with leak-free labels, deduplicated model_version, and accurate persisted flag (#2, #4, #10, #11)
  const oldPersistStart = code.indexOf('        if (persist) {')
  const oldPersistEnd = code.indexOf('        if (!manager) {')
  if (oldPersistStart === -1 || oldPersistEnd === -1) {
    throw new Error('Could not locate persist/redaction block in predict-risk/route.ts')
  }

  const newPersistAndRedaction = `        // Check project-level manager assignment for financial visibility
        let canViewBudget = globalManager
        if (!canViewBudget) {
          const pmCheck = await pool.query(
            \`SELECT 1 FROM project_managers
             WHERE tenant_id = $1 AND project_id = $2 AND user_id = $3\`,
            [user.tenantId, projectId, user.id],
          )
          canViewBudget = (pmCheck.rowCount ?? 0) > 0
        }

        let didPersist = false
        if (persist) {
          try {
            const effectiveSpend = Math.max(payload.committed_cost, payload.actual_cost)
            const burnRatio =
              budgetKnown && numericBudget > 0 ? Number((effectiveSpend / numericBudget).toFixed(4)) : null
            const hoursBurnRatio =
              payload.allocated_hours > 0
                ? Number((payload.actual_hours / payload.allocated_hours).toFixed(4))
                : null
            // Only record realized outcomes on completed projects to avoid target leakage from current telemetry
            const isCompleted = project.status === 'completed'
            const realizedDelayedOutcome = isCompleted ? Number(project.days_remaining ?? 0) < 0 : null
            const realizedOverrunPct =
              isCompleted && budgetKnown && numericBudget > 0
                ? Number((((effectiveSpend - numericBudget) / numericBudget) * 100).toFixed(2))
                : null
            const schedPressure =
              payload.days_remaining < 0
                ? 1
                : Number(Math.max(0, Math.min(1, (90 - payload.days_remaining) / 90)).toFixed(4))

            const overloadWeeks = Number(payload.overload_weeks ?? payload.overloaded_member_count ?? 0)
            const scopeChanges = Number(payload.scope_changes ?? 0)

            await pool.query(
              \`INSERT INTO public.project_snapshot (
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
                 cost_overrun_pct = COALESCE(EXCLUDED.cost_overrun_pct, public.project_snapshot.cost_overrun_pct)\`,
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
              const verStr = String(prediction.model_card?.version ?? 'gb-v3.2')
              const trainRows = Number(metrics.training_rows ?? 0)
              const existingMv = await pool.query(
                \`SELECT id FROM public.model_version
                 WHERE tenant_id = $1 AND version = $2 AND training_rows = $3
                 ORDER BY id DESC LIMIT 1\`,
                [user.tenantId, verStr, trainRows],
              )
              if ((existingMv.rowCount ?? 0) > 0) {
                modelVersionId = Number(existingMv.rows[0].id)
              } else {
                const mvRes = await pool.query(
                  \`INSERT INTO public.model_version (
                     tenant_id, model_name, version, precision_score, recall_score,
                     roc_auc, brier_score, mae_cost, training_rows, feature_names
                   )
                   VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
                   RETURNING id\`,
                  [
                    user.tenantId,
                    String(prediction.model_card?.model_name ?? 'PortfolioIQ GradientBoost Risk Ensemble'),
                    verStr,
                    metrics.precision ?? null,
                    metrics.recall ?? null,
                    metrics.roc_auc ?? null,
                    brierScore,
                    metrics.mae_cost_multiplier ?? null,
                    trainRows,
                    JSON.stringify(prediction.model_card?.features_used ?? []),
                  ],
                )
                modelVersionId = Number(mvRes.rows[0]?.id ?? null)
              }
            }

            const riskLevel =
              prediction.risk_band === 'High' || prediction.risk_band === 'Medium' || prediction.risk_band === 'Low'
                ? prediction.risk_band
                : 'Low'

            await pool.query(
              \`INSERT INTO public.prediction_result (
                 tenant_id, project_id, model_version_id, risk_score, risk_level,
                 overrun_probability, projected_final_cost, delay_probability,
                 cost_overrun_probability, risk_band, model_version, top_drivers,
                 model_source, cold_start_active, brier_score
               )
               VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13, $14, $15)\`,
              [
                user.tenantId,
                projectId,
                modelVersionId,
                prediction.risk_score,
                riskLevel,
                Number((prediction.cost_overrun_probability / 100).toFixed(4)),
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

        if (!canViewBudget) {
          prediction.projected_final_cost = null
          prediction.top_drivers = prediction.top_drivers.map((d) =>
            d.factor.includes('Budget')
              ? { ...d, detail: 'Budget and cost details restricted to project managers.' }
              : d,
          )
        }

        return NextResponse.json({
          success: true,
          persisted: didPersist,
          predictedAt: new Date().toISOString(),
          modelSource,
          coldStartActive,
          brierScore,
          budgetKnown,
          prediction,
        })
      })
`
  const closingIdx = code.indexOf('      })', oldPersistEnd)
  code = code.slice(0, oldPersistStart) + newPersistAndRedaction + code.slice(closingIdx + 8)
  fs.writeFileSync(p, code, 'utf8')
}

// 6. src/app/projects/delivery-risk/page.tsx (#3: initial setBudgetKnown + gate/cold-start badges; #13: null projected_final_cost display)
{
  const p = 'src/app/projects/delivery-risk/page.tsx'
  let code = fs.readFileSync(p, 'utf8')

  const getBlockOld = `        if (res.ok && body.success && active) {
          setPrediction(body.prediction)
          setModelSource(body.modelSource ?? 'ml')
        }`
  const getBlockNew = `        if (res.ok && body.success && active) {
          setPrediction(body.prediction)
          setModelSource(body.modelSource ?? 'calibrated_baseline')
          setBudgetKnown(body.budgetKnown !== false)
          if (body.predictedAt) setPredictedAt(body.predictedAt)
        }`
  if (!code.includes(getBlockOld)) {
    throw new Error('Could not find GET handler block in delivery-risk/page.tsx')
  }
  code = code.replace(getBlockOld, getBlockNew)

  const badgeBlockOld = `                <span className="rounded-full bg-[#edf4ff] px-2.5 py-0.5 text-[9px] font-semibold text-[#2868e8]">
                  Inference mode: {modelSource === 'tenant_ml' ? 'Tenant GradientBoosting ML' : modelSource === 'calibrated_baseline' ? 'Calibrated ML Baseline (Cold-Start)' : 'Deterministic Fallback'}
                </span>`
  const badgeBlockNew = `                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="rounded-full bg-[#edf4ff] px-2.5 py-0.5 text-[9px] font-semibold text-[#2868e8]">
                    Inference mode: {modelSource === 'tenant_ml' ? 'Tenant GradientBoosting ML' : modelSource === 'calibrated_baseline' ? 'Calibrated ML Baseline (Cold-Start)' : 'Deterministic Fallback'}
                  </span>
                  <span
                    className={\`rounded-full px-2.5 py-0.5 text-[9px] font-semibold \${
                      metrics?.quality_gate_passed === false
                        ? 'bg-[#fff2f2] text-[#b42318]'
                        : 'bg-[#ecfdf3] text-[#027a48]'
                    }\`}
                  >
                    {metrics?.quality_gate_passed === false
                      ? 'Quality Gate: Rejected (Baseline Active)'
                      : 'Quality Gate: Passed'}
                  </span>
                  <span
                    className={\`rounded-full px-2.5 py-0.5 text-[9px] font-semibold \${
                      (metrics?.cold_start_active ?? modelSource !== 'tenant_ml')
                        ? 'bg-[#fffaeb] text-[#b54708]'
                        : 'bg-[#eef4ff] text-[#1d4ed8]'
                    }\`}
                  >
                    {(metrics?.cold_start_active ?? modelSource !== 'tenant_ml')
                      ? 'Cold-Start Active'
                      : 'Tenant ML Active'}
                  </span>
                </div>`
  if (!code.includes(badgeBlockOld)) {
    throw new Error('Could not find inference badge block in delivery-risk/page.tsx')
  }
  code = code.replace(badgeBlockOld, badgeBlockNew)

  const nullCostOld = `{activePrediction ? formatPkr(activePrediction.projected_final_cost) : '—'}`
  const nullCostNew = `{!activePrediction
                      ? '—'
                      : activePrediction.projected_final_cost == null
                        ? 'Restricted (Manager only)'
                        : formatPkr(activePrediction.projected_final_cost)}`
  if (!code.includes(nullCostOld)) {
    throw new Error('Could not find projected_final_cost display in delivery-risk/page.tsx')
  }
  code = code.replace(nullCostOld, nullCostNew)

  fs.writeFileSync(p, code, 'utf8')
}

console.log('Batch 3 Done: All Backend Routes, Health Model & UI patches applied cleanly!')
