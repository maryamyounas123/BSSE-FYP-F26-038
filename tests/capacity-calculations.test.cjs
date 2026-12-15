const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const ts = require('typescript')

// Load the real TypeScript capacity helpers without requiring a database connection.
const sourcePath = path.join(__dirname, '..', 'src', 'lib', 'capacity.ts')
const source = fs.readFileSync(sourcePath, 'utf8')
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
  },
})
const moduleObject = { exports: {} }
vm.runInNewContext(compiled.outputText, {
  exports: moduleObject.exports,
  module: moduleObject,
  require,
  console,
  Map,
  Set,
  Date,
  Math,
  Promise,
})
const capacity = moduleObject.exports

const weekdays = (start, count) =>
  Array.from({ length: count }, (_, index) => {
    const date = new Date(`${start}T00:00:00.000Z`)
    date.setUTCDate(date.getUTCDate() + index)
    return date.toISOString().slice(0, 10)
  })

test('01 - a 40-hour employee has 40 effective hours with no leave or holidays', () => {
  assert.equal(capacity.calculateLeaveHolidayDeduction(40, weekdays('2026-11-23', 5).map(date => ({ date }))), 0)
  assert.equal(capacity.calculateEffectiveCapacity(40, 0), 40)
})

test('02 - a 20-hour part-time employee has a 4-hour daily capacity', () => {
  const days = weekdays('2026-11-23', 5).map((date, index) => ({
    date,
    approvedLeaveHours: index === 0 ? [4] : [],
  }))
  assert.equal(capacity.calculateLeaveHolidayDeduction(20, days), 4)
  assert.equal(capacity.calculateEffectiveCapacity(20, 4), 16)
})

test('03 - approved full-day leave deducts 8 hours for a 40-hour employee', () => {
  const days = weekdays('2026-11-23', 5).map((date, index) => ({
    date,
    approvedLeaveHours: index < 2 ? [8] : [],
  }))
  assert.equal(capacity.calculateLeaveHolidayDeduction(40, days), 16)
})

test('04 - pending leave does not reduce capacity when no approved leave is supplied', () => {
  const days = weekdays('2026-11-23', 5).map(date => ({ date, approvedLeaveHours: [] }))
  assert.equal(capacity.calculateLeaveHolidayDeduction(40, days), 0)
})

test('05 - rejected leave does not reduce capacity when no approved leave is supplied', () => {
  const days = weekdays('2026-11-23', 5).map(date => ({ date, approvedLeaveHours: [] }))
  assert.equal(capacity.calculateLeaveHolidayDeduction(40, days), 0)
})

test('06 - one full-day public holiday deducts 8 hours', () => {
  const days = weekdays('2026-11-23', 5).map((date, index) => ({
    date,
    holidayHours: index === 2 ? 8 : 0,
  }))
  assert.equal(capacity.calculateLeaveHolidayDeduction(40, days), 8)
})

test('07 - leave in the middle of the week deducts only the affected days', () => {
  const days = weekdays('2026-11-23', 5).map((date, index) => ({
    date,
    approvedLeaveHours: index === 2 ? [8] : [],
  }))
  assert.equal(capacity.calculateLeaveHolidayDeduction(40, days), 8)
  assert.equal(capacity.calculateEffectiveCapacity(40, 8), 32)
})

test('08 - overlapping leave and holiday on one day are not double-counted', () => {
  const days = weekdays('2026-11-23', 5).map((date, index) => ({
    date,
    approvedLeaveHours: index === 0 ? [8] : [],
    holidayHours: index === 0 ? 8 : 0,
  }))
  assert.equal(capacity.calculateLeaveHolidayDeduction(40, days), 8)
})

test('09 - weekend leave and holidays do not reduce weekday capacity', () => {
  const days = ['2026-11-28', '2026-11-29'].map(date => ({
    date,
    approvedLeaveHours: [8],
    holidayHours: 8,
  }))
  assert.equal(capacity.calculateLeaveHolidayDeduction(40, days), 0)
})

test('10 - a date range spanning two weeks produces two Monday week starts', () => {
  assert.deepEqual(
    Array.from(capacity.weeksForDateRange('2026-11-27', '2026-12-01')),
    ['2026-11-23', '2026-11-30'],
  )
})

test('11 - a three-day partial-week booking allocates 24 hours from a 40-hour week', () => {
  assert.equal(capacity.hoursForWeekInDateRange(40, '2026-11-23', '2026-11-23', '2026-11-25'), 24)
})

test('12 - replacing an existing project allocation does not double-count its old hours', () => {
  assert.equal(capacity.availableForAllocation(40, 30, 10), 20)
  assert.equal(capacity.availableForAllocation(40, 30, 0), 10)
})

test('13 - utilization handles zero effective capacity safely', () => {
  assert.equal(capacity.utilizationPercentage(0, 0), 0)
  assert.equal(capacity.utilizationPercentage(5, 0), null)
  assert.equal(capacity.utilizationPercentage(36, 40), 90)
})

test('14 - week calculation always normalizes to Monday', () => {
  assert.equal(capacity.mondayOfDate('2026-11-26'), '2026-11-23')
  assert.equal(capacity.mondayOfDate('2026-11-29'), '2026-11-23')
})
