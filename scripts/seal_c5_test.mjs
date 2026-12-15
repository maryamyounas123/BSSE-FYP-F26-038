import fs from 'node:fs'

const p = 'src/lib/health-model.ts'
let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
code = code.replace(
`  let normalizedRisk = input.predictedRiskScore
  if (normalizedRisk !== null && normalizedRisk !== undefined) {
    if (input.riskScoreScale === '0-1') {
      normalizedRisk = normalizedRisk * 100
    } else if (input.riskScoreScale === undefined && normalizedRisk > 0 && normalizedRisk < 1) {
      normalizedRisk = normalizedRisk * 100
    }
  }`,
`  let normalizedRisk = input.predictedRiskScore
  if (normalizedRisk !== null && normalizedRisk !== undefined && input.riskScoreScale === '0-1') {
    normalizedRisk = normalizedRisk * 100
  }`,
)
fs.writeFileSync(p, code, 'utf8')
