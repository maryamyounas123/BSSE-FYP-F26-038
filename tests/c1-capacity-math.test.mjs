import assert from 'node:assert/strict'

function mondayOfDate(value) {
  const date = new Date(`${value}T00:00:00.000Z`)
  const day = date.getUTCDay()
  date.setUTCDate(date.getUTCDate() - ((day + 6) % 7))
  return date.toISOString().slice(0, 10)
}

function calculateLeaveHolidayDeduction(weeklyCapacity, days) {
  const maximumDailyHours = weeklyCapacity / 5
  return days.reduce((total, day) => {
    const weekday = new Date(`${day.date}T00:00:00.000Z`).getUTCDay()
    if (weekday === 0 || weekday === 6) return total
    const approvedLeave = Math.max(0, ...(day.approvedLeaveHours ?? []))
    const holiday = Math.max(0, day.holidayHours ?? 0)
    return total + Math.min(maximumDailyHours, Math.max(approvedLeave, holiday))
  }, 0)
}

function calculateEffectiveCapacity(weeklyCapacity, deductionHours) {
  return Math.max(0, weeklyCapacity - deductionHours)
}

function availableForAllocation(effectiveCapacity, bookedHours, replaceableProjectHours = 0) {
  return Math.max(0, effectiveCapacity - (bookedHours - replaceableProjectHours))
}

function hoursForWeekInDateRange(weeklyHours, weekStart, startDate, endDate) {
  const monday = new Date(`${weekStart}T00:00:00.000Z`)
  let workingDays = 0
  for (let offset = 0; offset < 5; offset += 1) {
    const date = new Date(monday)
    date.setUTCDate(date.getUTCDate() + offset)
    const day = date.toISOString().slice(0, 10)
    if (day >= startDate && day <= endDate) workingDays += 1
  }
  return Number(((weeklyHours * workingDays) / 5).toFixed(2))
}

function detectSustainedOverloadWeeks(weeklyUtilizations, warningThreshold = 90, consecutiveWeeks = 3) {
  const overloadedWeeks = []
  let streak = []
  for (const item of weeklyUtilizations) {
    const isOver = item.utilization === null || item.utilization > 100 || item.utilization >= warningThreshold
    if (isOver) {
      streak.push(item.week_start)
    } else {
      if (streak.length >= consecutiveWeeks) overloadedWeeks.push(...streak)
      streak = []
    }
  }
  if (streak.length >= consecutiveWeeks) overloadedWeeks.push(...streak)
  return overloadedWeeks
}

const cases = [
  ['Case 1: Full-time 40h, 0 leave/holiday -> 40h effective', () => {
    const ded = calculateLeaveHolidayDeduction(40, [])
    assert.equal(calculateEffectiveCapacity(40, ded), 40)
  }],
  ['Case 2: Full-time 40h, 1 full-day approved leave -> 32h effective', () => {
    const ded = calculateLeaveHolidayDeduction(40, [{ date: '2026-12-02', approvedLeaveHours: [8] }])
    assert.equal(ded, 8)
    assert.equal(calculateEffectiveCapacity(40, ded), 32)
  }],
  ['Case 3: Full-time 40h, half-day leave (4h) -> 36h effective', () => {
    const ded = calculateLeaveHolidayDeduction(40, [{ date: '2026-12-03', approvedLeaveHours: [4] }])
    assert.equal(calculateEffectiveCapacity(40, ded), 36)
  }],
  ['Case 4: Full-time 40h, full 5-day leave -> 0h effective', () => {
    const days = ['2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04'].map((date) => ({
      date,
      approvedLeaveHours: [8],
    }))
    const ded = calculateLeaveHolidayDeduction(40, days)
    assert.equal(ded, 40)
    assert.equal(calculateEffectiveCapacity(40, ded), 0)
  }],
  ['Case 5: Part-time 20h (4h/day), 1-day leave capped at 4h -> 16h effective', () => {
    const ded = calculateLeaveHolidayDeduction(20, [{ date: '2026-12-01', approvedLeaveHours: [8] }])
    assert.equal(ded, 4)
    assert.equal(calculateEffectiveCapacity(20, ded), 16)
  }],
  ['Case 6: Part-time 24h (4.8h/day), 2-day holiday -> 14.4h effective', () => {
    const ded = calculateLeaveHolidayDeduction(24, [
      { date: '2026-12-01', holidayHours: 8 },
      { date: '2026-12-02', holidayHours: 8 },
    ])
    assert.equal(Number(ded.toFixed(2)), 9.6)
    assert.equal(Number(calculateEffectiveCapacity(24, ded).toFixed(2)), 14.4)
  }],
  ['Case 7: Public holiday on Saturday/Sunday -> 0h deduction (40h effective)', () => {
    const ded = calculateLeaveHolidayDeduction(40, [
      { date: '2026-12-05', holidayHours: 8 }, // Saturday
      { date: '2026-12-06', holidayHours: 8 }, // Sunday
    ])
    assert.equal(ded, 0)
    assert.equal(calculateEffectiveCapacity(40, ded), 40)
  }],
  ['Case 8: Overlapping leave + holiday on same weekday -> deducted once (32h, not 24h)', () => {
    const ded = calculateLeaveHolidayDeduction(40, [
      { date: '2026-12-02', approvedLeaveHours: [8], holidayHours: 8 },
    ])
    assert.equal(ded, 8)
    assert.equal(calculateEffectiveCapacity(40, ded), 32)
  }],
  ['Case 9: Pending leave does NOT reduce effective capacity', () => {
    const ded = calculateLeaveHolidayDeduction(40, [
      { date: '2026-12-04', pendingLeaveHours: [8] },
    ])
    assert.equal(ded, 0)
    assert.equal(calculateEffectiveCapacity(40, ded), 40)
  }],
  ['Case 10: Partial-week range (Wed-Fri = 3 working days of 40h/wk) -> 24h', () => {
    const hours = hoursForWeekInDateRange(40, '2026-11-30', '2026-12-02', '2026-12-04')
    assert.equal(hours, 24)
  }],
  ['Case 11: Replaceable existing project booking calculation', () => {
    // 32h effective, 28h booked total (16h on same project replaceable) -> 20h available
    assert.equal(availableForAllocation(32, 28, 16), 20)
  }],
  ['Case 12: 12-week sustained overload streak (>= 3 consecutive weeks >= 90%)', () => {
    const timeline = [
      { week_start: '2026-11-30', utilization: 80 },
      { week_start: '2026-12-07', utilization: 95 },
      { week_start: '2026-12-14', utilization: 100 },
      { week_start: '2026-12-21', utilization: 110 },
      { week_start: '2026-12-28', utilization: 70 },
    ]
    assert.deepEqual(detectSustainedOverloadWeeks(timeline, 90, 3), [
      '2026-12-07',
      '2026-12-14',
      '2026-12-21',
    ])
    assert.equal(mondayOfDate('2026-12-03'), '2026-11-30')
  }],
]

let passed = 0
for (const [name, fn] of cases) {
  fn()
  passed++
  console.log(`[PASS] ${name}`)
}
console.log(`\n=== C1 Hand-Computed Capacity Tests: ${passed}/${cases.length} passed ===`)