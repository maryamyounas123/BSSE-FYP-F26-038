export type HealthStatus = 'green' | 'amber' | 'red' | 'unknown'
export type BudgetTrackingStatus = 'tracked' | 'unknown'

export const HEALTH_MODEL_CONFIG = {
  version: '3.2',
  weights: {
    capacity: 0.35,
    cost: 0.35,
    risk: 0.3,
  },
  thresholds: {
    greenMin: 80,
    amberMin: 55,
  },
  guardrails: {
    redPillarBelow: 45,
    amberPillarBelow: 70,
  },
  neutralUnknownBudgetScore: 68,
} as const

export interface ProjectHealthInput {
  projectId: number
  projectName: string
  budgetTotal: number | null | undefined
  committedCost: number
  actualCost: number
  overloadedMemberCount: number
  totalMemberCount: number
  avgUtilizationPct: number
  predictedRiskScore?: number | null
  riskScoreScale?: '0-1' | '0-100'
  overdueDemandCount?: number
}

export interface ProjectHealthResult {
  projectId: number
  projectName: string
  status: HealthStatus
  compositeScore: number | null
  capacityScore: number | null
  costScore: number | null
  riskScore: number | null
  budgetStatus: BudgetTrackingStatus
  costVariancePct: number | null
  reasons: string[]
}

function clamp(val: number, min = 0, max = 100): number {
  return Math.max(min, Math.min(max, Math.round(val * 100) / 100))
}

function unknownResult(input: ProjectHealthInput, reason: string): ProjectHealthResult {
  return {
    projectId: input.projectId,
    projectName: input.projectName,
    status: 'unknown',
    compositeScore: null,
    capacityScore: null,
    costScore: null,
    riskScore: null,
    budgetStatus: 'unknown',
    costVariancePct: null,
    reasons: [reason],
  }
}

export function evaluateProjectHealth(input: ProjectHealthInput): ProjectHealthResult {
  const numericChecks = [
    input.committedCost,
    input.actualCost,
    input.avgUtilizationPct,
    input.overloadedMemberCount,
    input.totalMemberCount,
    input.overdueDemandCount ?? 0,
  ]
  const hasCorruptBudget =
    input.budgetTotal !== null &&
    input.budgetTotal !== undefined &&
    !Number.isFinite(Number(input.budgetTotal))

  if (
    hasCorruptBudget ||
    numericChecks.some((v) => !Number.isFinite(v)) ||
    (input.predictedRiskScore !== null &&
      input.predictedRiskScore !== undefined &&
      !Number.isFinite(input.predictedRiskScore))
  ) {
    return unknownResult(input, 'Invalid or non-finite telemetry detected (NaN/Inf fail-closed guard triggered)')
  }

  const rawBudget = input.budgetTotal !== null && input.budgetTotal !== undefined ? Number(input.budgetTotal) : 0
  if (
    rawBudget < 0 ||
    input.committedCost < 0 ||
    input.actualCost < 0 ||
    input.overloadedMemberCount < 0 ||
    input.totalMemberCount < 0 ||
    (input.overdueDemandCount ?? 0) < 0 ||
    input.avgUtilizationPct < 0
  ) {
    return unknownResult(input, 'Out-of-range telemetry detected (negative telemetry fail-closed guard)')
  }

  if (input.predictedRiskScore !== null && input.predictedRiskScore !== undefined) {
    const r = input.predictedRiskScore
    const maxAllowed = input.riskScoreScale === '0-1' ? 1 : 100
    if (r < 0 || r > maxAllowed) {
      return unknownResult(input, `Out-of-range predicted risk score (${r}) for scale ${input.riskScoreScale ?? '0-100'}`)
    }
  }

  const reasons: string[] = []

  const overloadRatio =
    input.totalMemberCount > 0 ? input.overloadedMemberCount / input.totalMemberCount : 0
  let capacityScore = input.totalMemberCount === 0 ? 50 : 100
  if (input.totalMemberCount === 0) {
    reasons.push('No team members staffed on project yet (neutral capacity baseline)')
  }
  if (input.avgUtilizationPct > 100) {
    capacityScore -= (input.avgUtilizationPct - 100) * 1.8
    reasons.push(`Team utilization is ${Math.round(input.avgUtilizationPct)}% (above 100% cap)`)
  } else if (input.avgUtilizationPct > 85) {
    capacityScore -= (input.avgUtilizationPct - 85) * 0.8
  }
  if (overloadRatio > 0) {
    capacityScore -= overloadRatio * 40
    reasons.push(`${input.overloadedMemberCount} team member(s) overloaded`)
  }
  capacityScore = clamp(capacityScore)

  const budgetTotal = rawBudget
  const hasBudget = budgetTotal > 0
  const projectedCost = Math.max(input.actualCost, input.committedCost)
  const costVariancePct = hasBudget
    ? Math.round(((projectedCost - budgetTotal) / budgetTotal) * 10000) / 100
    : null

  let costScore: number = HEALTH_MODEL_CONFIG.neutralUnknownBudgetScore
  if (hasBudget && costVariancePct !== null) {
    costScore = 100
    if (costVariancePct > 0) {
      costScore -= Math.max(1, costVariancePct * 2.5)
      reasons.push(`Projected spend is ${costVariancePct.toFixed(1)}% over budget`)
    }
    costScore = clamp(costScore)
  } else {
    reasons.push('Project budget not configured (cost variance unknown; capped at Amber)')
  }

  let normalizedRisk = input.predictedRiskScore
  if (normalizedRisk !== null && normalizedRisk !== undefined && input.riskScoreScale === '0-1') {
    normalizedRisk = normalizedRisk * 100
  }

  const rawRiskPenalty =
    normalizedRisk !== null && normalizedRisk !== undefined
      ? normalizedRisk
      : Math.min(100, (input.overdueDemandCount ?? 0) * 18 + (overloadRatio > 0.3 ? 25 : 0))

  const riskScore = clamp(100 - rawRiskPenalty)
  if (riskScore < HEALTH_MODEL_CONFIG.thresholds.amberMin) {
    reasons.push(`Elevated delivery risk index (${Math.round(rawRiskPenalty)}% risk score)`)
  }

  const compositeScore = clamp(
    capacityScore * HEALTH_MODEL_CONFIG.weights.capacity +
      costScore * HEALTH_MODEL_CONFIG.weights.cost +
      riskScore * HEALTH_MODEL_CONFIG.weights.risk,
  )

  const minPillar = Math.min(capacityScore, costScore, riskScore)
  let status: HealthStatus = 'green'
  if (
    compositeScore < HEALTH_MODEL_CONFIG.thresholds.amberMin ||
    minPillar < HEALTH_MODEL_CONFIG.guardrails.redPillarBelow
  ) {
    status = 'red'
  } else if (
    !hasBudget ||
    compositeScore < HEALTH_MODEL_CONFIG.thresholds.greenMin ||
    minPillar < HEALTH_MODEL_CONFIG.guardrails.amberPillarBelow
  ) {
    status = 'amber'
  }

  if (reasons.length === 0) {
    reasons.push('Capacity, budget burn, and delivery risk are within healthy thresholds')
  }

  return {
    projectId: input.projectId,
    projectName: input.projectName,
    status,
    compositeScore,
    capacityScore,
    costScore,
    riskScore,
    budgetStatus: hasBudget ? 'tracked' : 'unknown',
    costVariancePct,
    reasons,
  }
}
