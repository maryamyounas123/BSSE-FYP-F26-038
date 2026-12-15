import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateProjectHealth } from '../src/lib/health-model.ts'

test('C5: fails closed to unknown status when predictedRiskScore or utilization is NaN', () => {
  const res = evaluateProjectHealth({
    projectId: 1,
    projectName: 'NaN Telemetry Test',
    budgetTotal: 100000,
    committedCost: 50000,
    actualCost: 40000,
    overloadedMemberCount: 0,
    totalMemberCount: 3,
    avgUtilizationPct: Number.NaN,
    predictedRiskScore: Number.NaN,
  })
  assert.equal(res.status, 'unknown')
})

test('C5: fails closed to unknown status when overdueDemandCount is NaN', () => {
  const res = evaluateProjectHealth({
    projectId: 4,
    projectName: 'NaN Demand Test',
    budgetTotal: 500000,
    committedCost: 50000,
    actualCost: 40000,
    overloadedMemberCount: 0,
    totalMemberCount: 4,
    avgUtilizationPct: 60,
    overdueDemandCount: Number.NaN,
  })
  assert.equal(res.status, 'unknown')
})

test('C5: fails closed to unknown status when budgetTotal is corrupt NaN/Infinity', () => {
  const res = evaluateProjectHealth({
    projectId: 5,
    projectName: 'Corrupt Budget Test',
    budgetTotal: Number.NaN,
    committedCost: 50000,
    actualCost: 40000,
    overloadedMemberCount: 0,
    totalMemberCount: 4,
    avgUtilizationPct: 60,
  })
  assert.equal(res.status, 'unknown')
})

test('C5: caps unknown-budget projects (null/0) at amber instead of green', () => {
  const res = evaluateProjectHealth({
    projectId: 2,
    projectName: 'No Budget Project',
    budgetTotal: null,
    committedCost: 20000,
    actualCost: 10000,
    overloadedMemberCount: 0,
    totalMemberCount: 4,
    avgUtilizationPct: 65,
    predictedRiskScore: 15,
  })
  assert.equal(res.budgetStatus, 'unknown')
  assert.equal(res.status, 'amber')
})

test('C5: respects explicit riskScoreScale 0-1 vs 0-100 without boundary ambiguity', () => {
  const onePct = evaluateProjectHealth({
    projectId: 6,
    projectName: 'One Percent Risk',
    budgetTotal: 500000,
    committedCost: 100000,
    actualCost: 80000,
    overloadedMemberCount: 0,
    totalMemberCount: 4,
    avgUtilizationPct: 70,
    predictedRiskScore: 1,
    riskScoreScale: '0-100',
  })
  assert.equal(onePct.riskScore, 99)
  assert.equal(onePct.status, 'green')

  const probScale = evaluateProjectHealth({
    projectId: 3,
    projectName: 'Probability Scale Project',
    budgetTotal: 500000,
    committedCost: 100000,
    actualCost: 80000,
    overloadedMemberCount: 0,
    totalMemberCount: 4,
    avgUtilizationPct: 70,
    predictedRiskScore: 0.85,
    riskScoreScale: '0-1',
  })
  assert.equal(probScale.riskScore, 15)
  assert.equal(probScale.status, 'red')
})
