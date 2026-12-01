import test from 'node:test'
import assert from 'node:assert/strict'
import {
  availableForAllocation,
  calculateEffectiveCapacity,
  calculateLeaveHolidayDeduction,
  hoursForWeekInDateRange,
  mondayOfDate,
  projectDateWarnings,
  utilizationPercentage,
  weeksForDateRange,
} from '../src/lib/capacity.ts'

test('weeks start on Monday for Monday, Wednesday, Saturday and Sunday dates', () => {
  assert.equal(mondayOfDate('2026-11-16'), '2026-11-16')
  assert.equal(mondayOfDate('2026-11-18'), '2026-11-16')
  assert.equal(mondayOfDate('2026-11-21'), '2026-11-16')
  assert.equal(mondayOfDate('2026-11-22'), '2026-11-16')
})

test('date ranges return each distinct Monday week touched', () => {
  assert.deepEqual(weeksForDateRange('2026-11-16', '2026-11-20'), ['2026-11-16'])
  assert.deepEqual(weeksForDateRange('2026-11-19', '2026-11-24'), ['2026-11-16', '2026-11-23'])
})

test('full five-day booking keeps all weekly hours', () => {
  assert.equal(hoursForWeekInDateRange(40, '2026-11-16', '2026-11-16', '2026-11-20'), 40)
})

test('two working days in a week scale a 40-hour allocation to 16 hours', () => {
  assert.equal(hoursForWeekInDateRange(40, '2026-11-16', '2026-11-16', '2026-11-17'), 16)
})

test('weekend-only date range contributes no weekday capacity', () => {
  assert.equal(hoursForWeekInDateRange(40, '2026-11-16', '2026-11-21', '2026-11-22'), 0)
})

test('effective capacity subtracts leave and never falls below zero', () => {
  assert.equal(calculateEffectiveCapacity(40, 8), 32)
  assert.equal(calculateEffectiveCapacity(20, 24), 0)
})

test('approved leave and holidays deduct only weekdays and cap each day', () => {
  const deduction = calculateLeaveHolidayDeduction(40, [
    { date: '2026-11-16', approvedLeaveHours: [8, 4], holidayHours: 0 },
    { date: '2026-11-17', approvedLeaveHours: [], holidayHours: 12 },
    { date: '2026-11-21', approvedLeaveHours: [8], holidayHours: 8 },
  ])
  assert.equal(deduction, 16)
})

test('overlapping leave and holiday on one day are not double-counted', () => {
  const deduction = calculateLeaveHolidayDeduction(24, [
    { date: '2026-11-16', approvedLeaveHours: [4], holidayHours: 8 },
  ])
  assert.equal(deduction, 4.8)
})

test('utilization handles normal and zero-capacity weeks', () => {
  assert.equal(utilizationPercentage(20, 40), 50)
  assert.equal(utilizationPercentage(0, 0), 0)
  assert.equal(utilizationPercentage(5, 0), null)
})

test('available allocation accounts for hours replaced on the same project', () => {
  assert.equal(availableForAllocation(40, 30, 10), 20)
  assert.equal(availableForAllocation(24, 30, 0), 0)
})

test('project date windows warn without blocking bookings outside the project dates', () => {
  assert.deepEqual(
    projectDateWarnings('2026-11-16', '2026-12-31', '2026-11-09', '2027-01-01'),
    [
      'Booking starts before the project start date (2026-11-16).',
      'Booking ends after the project end date (2026-12-31).',
    ],
  )
  assert.deepEqual(projectDateWarnings(null, null, '2026-11-16', '2026-11-22'), [])
})
