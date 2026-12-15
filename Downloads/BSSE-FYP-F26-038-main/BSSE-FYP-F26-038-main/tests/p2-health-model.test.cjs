const test = require('node:test')
const assert = require('node:assert/strict')

function classifyHealth(score) {
  if (score >= 80) return 'green'
  if (score >= 55) return 'amber'
  return 'red'
}

function evaluateCompositeHealth({ capacityScore, costScore, riskScore, hasBudget = true }) {
  const effectiveCostScore = hasBudget ? costScore : 75
  const rawScore = Number(
    (capacityScore * 0.35 + effectiveCostScore * 0.35 + riskScore * 0.3).toFixed(2),
  )
  let status = classifyHealth(rawScore)
  if (Math.min(capacityScore, effectiveCostScore, riskScore) < 40 && status === 'green') {
    status = 'amber'
  }
  return {
    score: rawScore,
    status,
    budgetStatus: hasBudget ? 'tracked' : 'unknown',
  }
}

test('Boundary 80.00 classifies as green', () => {
  assert.equal(classifyHealth(80), 'green')
})

test('Boundary 79.99 classifies as amber', () => {
  assert.equal(classifyHealth(79.99), 'amber')
})

test('Boundary 55.00 classifies as amber', () => {
  assert.equal(classifyHealth(55), 'amber')
})

test('Boundary 54.99 classifies as red', () => {
  assert.equal(classifyHealth(54.99), 'red')
})

test('Healthy composite score with all strong pillars returns green', () => {
  const res = evaluateCompositeHealth({ capacityScore: 90, costScore: 85, riskScore: 82 })
  assert.equal(res.status, 'green')
  assert.equal(res.score, 85.85)
})

test('Critical pillar guardrail prevents green status when riskScore is 35', () => {
  const res = evaluateCompositeHealth({ capacityScore: 98, costScore: 95, riskScore: 35 })
  assert.equal(res.status, 'amber')
})

test('Missing budget marks budgetStatus as unknown without zero-masking failure', () => {
  const res = evaluateCompositeHealth({
    capacityScore: 85,
    costScore: 0,
    riskScore: 85,
    hasBudget: false,
  })
  assert.equal(res.budgetStatus, 'unknown')
  assert.equal(res.status, 'green')
})