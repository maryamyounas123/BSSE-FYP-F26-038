import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import pg from 'pg'

for (const f of ['.env.local', '.env']) {
  if (fs.existsSync(f)) {
    for (const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
    }
  }
}

test('evaluateProjectHealth behavioral checks (fail-closed, unknown budget amber-cap, riskScoreScale)', async () => {
  const mod = await import('../src/lib/health-model.ts')
  const { evaluateProjectHealth } = mod

  // 1. Healthy project -> green
  const green = evaluateProjectHealth({
    projectId: 1,
    projectName: 'Alpha',
    budgetTotal: 1000000,
    committedCost: 400000,
    actualCost: 350000,
    overloadedMemberCount: 0,
    totalMemberCount: 5,
    avgUtilizationPct: 75,
    predictedRiskScore: 20,
  })
  assert.equal(green.status, 'green')
  assert.equal(green.budgetStatus, 'tracked')

  // 2. Unknown budget -> amber cap (never pretends 0% variance green)
  const unknownBudget = evaluateProjectHealth({
    projectId: 2,
    projectName: 'Beta',
    budgetTotal: null,
    committedCost: 100000,
    actualCost: 50000,
    overloadedMemberCount: 0,
    totalMemberCount: 4,
    avgUtilizationPct: 65,
    predictedRiskScore: 15,
  })
  assert.equal(unknownBudget.status, 'amber')
  assert.equal(unknownBudget.budgetStatus, 'unknown')
  assert.equal(unknownBudget.costVariancePct, null)

  // 3. NaN, negative, >300% utilization, and out-of-range risk -> fail closed to 'unknown'
  for (const bad of [
    { avgUtilizationPct: Number.NaN },
    { committedCost: -50 },
    { avgUtilizationPct: -10 },
    { predictedRiskScore: 140 },
  ]) {
    const res = evaluateProjectHealth({
      projectId: 3,
      projectName: 'BadTelemetry',
      budgetTotal: 500000,
      committedCost: 100000,
      actualCost: 80000,
      overloadedMemberCount: 0,
      totalMemberCount: 3,
      avgUtilizationPct: 70,
      predictedRiskScore: 25,
      ...bad,
    })
    assert.equal(res.status, 'unknown')
  }

  // 4. Default riskScoreScale is '0-100' (0.5 is 0.5/100, NOT 50/100)
  const smallScoreDefault = evaluateProjectHealth({
    projectId: 4,
    projectName: 'ScaleCheck',
    budgetTotal: 500000,
    committedCost: 100000,
    actualCost: 100000,
    overloadedMemberCount: 0,
    totalMemberCount: 4,
    avgUtilizationPct: 70,
    predictedRiskScore: 0.5,
  })
  assert.equal(smallScoreDefault.riskScore, 99.5)
})

test('API & UI contracts for C5 scale, RBAC, leakage prevention, and initial load badges', () => {
  const projectsApi = fs.readFileSync('src/app/api/projects/route.ts', 'utf8')
  assert.match(projectsApi, /actualCostMap/)
  assert.match(projectsApi, /riskScoreScale:\s*'0-100'/)

  const reportsApi = fs.readFileSync('src/app/api/reports/route.ts', 'utf8')
  assert.match(reportsApi, /riskScoreScale:\s*'0-100'/)

  const predictApi = fs.readFileSync('src/app/api/projects/[id]/predict-risk/route.ts', 'utf8')
  assert.match(predictApi, /Number\.isInteger\(projectId\)/)
  assert.match(predictApi, /persist \? 'projects\.manage' : 'projects\.view'/)
  assert.match(predictApi, /persisted:\s*didPersist/)

  const uiPage = fs.readFileSync('src/app/projects/delivery-risk/page.tsx', 'utf8')
  const getSection = uiPage.slice(uiPage.indexOf('async function runPrediction'), uiPage.indexOf('async function triggerFreshPrediction'))
  assert.match(getSection, /setBudgetKnown\(body\.budgetKnown !== false\)/)
  assert.match(uiPage, /Quality Gate:/)
  assert.match(uiPage, /Cold-Start Active/)
  assert.match(uiPage, /Restricted \(Manager only\)/)
})

test('Neon DB accepts unknown health status, nullable delayed_outcome, and model_version brier_score', { skip: !process.env.DATABASE_URL }, async () => {
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
  await client.connect()
  try {
    await client.query('BEGIN')
    let tenantId = 1
    for (const candidate of [1, 2, 3, 4, 5]) {
      await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [String(candidate)])
      const tCheck = await client.query('SELECT id FROM tenants LIMIT 1')
      if ((tCheck.rowCount ?? 0) > 0) {
        tenantId = Number(tCheck.rows[0].id)
        break
      }
    }
    const pRes = await client.query('SELECT id FROM projects WHERE tenant_id = $1 LIMIT 1', [tenantId])
    const projectId = Number(pRes.rows[0].id)

    await client.query(
      `INSERT INTO public.project_health_snapshot (
         tenant_id, project_id, snapshot_date, health_status, composite_score,
         capacity_score, cost_score, risk_score, budget_status, cost_variance_pct, summary_reason
       )
       VALUES ($1, $2, CURRENT_DATE + 99, 'unknown', 0, 0, 0, 0, 'unknown', NULL, 'Behavioral test')
       ON CONFLICT (tenant_id, project_id, snapshot_date) DO UPDATE SET health_status = EXCLUDED.health_status`,
      [tenantId, projectId],
    )

    await client.query(
      `INSERT INTO public.project_snapshot (
         tenant_id, project_id, snapshot_date, utilisation_pct, overload_weeks,
         budget_burn_ratio, scope_changes, overdue_demand_count, hours_burn_ratio,
         schedule_pressure, delayed_outcome, cost_overrun_pct
       )
       VALUES ($1, $2, CURRENT_DATE + 99, 75, 0, NULL, 0, 0, NULL, 0.5, NULL, NULL)`,
      [tenantId, projectId],
    )

    const mvRes = await client.query(
      `INSERT INTO public.model_version (
         tenant_id, model_name, version, precision_score, recall_score, roc_auc, brier_score, mae_cost, training_rows, feature_names
       )
       VALUES ($1, 'TestModel', 'gb-v3.2', 0.85, 0.85, 0.88, 0.14, 0.12, 30, '[]'::jsonb)
       RETURNING id`,
      [tenantId],
    )
    assert.ok(Number(mvRes.rows[0].id) > 0)

    await client.query('ROLLBACK')
  } finally {
    await client.end()
  }
})
