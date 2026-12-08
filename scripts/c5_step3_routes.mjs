import fs from 'node:fs'
let dash = fs.readFileSync('src/app/api/dashboard/route.ts', 'utf8')

dash = dash.replace(
  `    const predictionMap = new Map<number, number>()
    try {
      const predCheck = await pool.query(
        \`SELECT to_regclass('public.prediction_result') AS tbl\`,
      )
      if (predCheck.rows[0]?.tbl) {
        const predRows = await pool.query(
          \`SELECT DISTINCT ON (project_id) project_id, risk_score, cold_start_active, brier_score
           FROM prediction_result
           WHERE tenant_id = $1
           ORDER BY project_id, created_at DESC\`,
          [user.tenantId],
        )
        for (const pr of predRows.rows) {
          predictionMap.set(Number(pr.project_id), Number(pr.risk_score))
        }
      }
    } catch {
      // Ignore if C5 table is not yet populated
    }`,
  `    const predictionMap = new Map<number, { riskScore: number; coldStartActive: boolean; brierScore: number | null }>()
    try {
      const predCheck = await pool.query(
        \`SELECT to_regclass('public.prediction_result') AS tbl\`,
      )
      if (predCheck.rows[0]?.tbl) {
        const predRows = await pool.query(
          \`SELECT DISTINCT ON (project_id) project_id, risk_score, cold_start_active, brier_score
           FROM prediction_result
           WHERE tenant_id = $1
           ORDER BY project_id, created_at DESC\`,
          [user.tenantId],
        )
        for (const pr of predRows.rows) {
          predictionMap.set(Number(pr.project_id), {
            riskScore: Number(pr.risk_score),
            coldStartActive: Boolean(pr.cold_start_active),
            brierScore: pr.brier_score !== null && pr.brier_score !== undefined ? Number(pr.brier_score) : null,
          })
        }
      }
    } catch {
      // Ignore if C5 table is not yet populated
    }`
)

dash = dash.replace(
  `      const health = evaluateProjectHealth({
        projectId: pid,
        projectName: String(project.name),
        budgetTotal: Number(project.raw_budget ?? 0),
        committedCost,
        actualCost,
        overloadedMemberCount: overloadedCount,
        totalMemberCount: members.length,
        avgUtilizationPct: avgUtilization,
        predictedRiskScore: predictionMap.get(pid) ?? null,
        overdueDemandCount: overdueDemandMap.get(pid) ?? 0,
      })

      healthCounts[health.status] += 1

      return {
        ...project,
        committed_cost: manager ? committedCost : null,
        actual_cost: manager ? actualCost : null,
        health,
      }`,
  `      const predMeta = predictionMap.get(pid) ?? null
      const health = evaluateProjectHealth({
        projectId: pid,
        projectName: String(project.name),
        budgetTotal: Number(project.raw_budget ?? 0),
        committedCost,
        actualCost,
        overloadedMemberCount: overloadedCount,
        totalMemberCount: members.length,
        avgUtilizationPct: avgUtilization,
        predictedRiskScore: predMeta ? predMeta.riskScore : null,
        riskScoreScale: '0-100',
        overdueDemandCount: overdueDemandMap.get(pid) ?? 0,
      })

      healthCounts[health.status] += 1

      return {
        ...project,
        committed_cost: manager ? committedCost : null,
        actual_cost: manager ? actualCost : null,
        predictionMeta: predMeta,
        health,
      }`
)

fs.writeFileSync('src/app/api/dashboard/route.ts', dash, 'utf8')
console.log('Step 3 Done: predict-risk/route.ts & dashboard/route.ts updated!')
