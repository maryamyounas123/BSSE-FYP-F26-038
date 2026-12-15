import fs from 'node:fs'

const p = 'src/app/projects/delivery-risk/page.tsx'
let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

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
console.log('Step 6 Done: delivery-risk/page.tsx updated cleanly!')
