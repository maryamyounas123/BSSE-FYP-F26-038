import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { Pool } from 'pg'
import nextEnv from '@next/env'
import { createSessionToken } from '../src/lib/session-token.ts'

const { loadEnvConfig } = nextEnv
loadEnvConfig(process.cwd())

const baseUrl = process.env.PORTFOLIOIQ_TEST_BASE_URL
if (process.env.PORTFOLIOIQ_RUN_CAPACITY_INTEGRATION !== 'yes') {
  throw new Error('Set PORTFOLIOIQ_RUN_CAPACITY_INTEGRATION=yes to allow isolated integration fixtures.')
}
if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not configured.')
if (!process.env.JWT_SECRET || Buffer.byteLength(process.env.JWT_SECRET) < 32) {
  throw new Error('JWT_SECRET must be configured with at least 32 bytes.')
}
if (!baseUrl || new URL(baseUrl).protocol !== 'http:' || new URL(baseUrl).hostname !== 'localhost') {
  throw new Error('PORTFOLIOIQ_TEST_BASE_URL must use http://localhost and point to a local PortfolioIQ server.')
}

const db = new Pool({ connectionString: process.env.DATABASE_URL, max: 4, connectionTimeoutMillis: 5000 })
const prefix = `__capacity_test_${randomBytes(8).toString('hex')}`
let tenantId
const tenantIds = new Set()
let managerCookie
let memberCookie
let secondaryManagerCookie
let primaryEmployeeId
let secondaryEmployeeId
let concurrentEmployeeId
let secondaryProjectId
const projectIds = []
const allocationIds = new Set()
const leaveIds = []
const holidayIds = []

function isoDate(date) {
  return date.toISOString().slice(0, 10)
}

function futureMonday(weeksAhead) {
  const date = new Date()
  date.setUTCHours(0, 0, 0, 0)
  date.setUTCDate(date.getUTCDate() + ((8 - date.getUTCDay()) % 7) + weeksAhead * 7)
  return isoDate(date)
}

function addDays(date, days) {
  const result = new Date(`${date}T00:00:00.000Z`)
  result.setUTCDate(result.getUTCDate() + days)
  return isoDate(result)
}

async function request(path, { method = 'GET', body, role = 'manager' } = {}) {
  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers: {
      origin: baseUrl,
      cookie: role === 'member'
        ? memberCookie
        : role === 'other-manager'
          ? secondaryManagerCookie
          : managerCookie,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const data = await response.json()
  return { response, data }
}

async function createSession(userId) {
  const user = await db.query(
    'SELECT tenant_id, role, name FROM users WHERE id = $1',
    [userId],
  )
  assert.equal(user.rowCount, 1, 'Test session user was not found.')
  const row = user.rows[0]
  const token = await createSessionToken({
    userId: Number(userId),
    tenantId: Number(row.tenant_id),
    role: row.role,
    name: row.name,
  })
  const tokenHash = createHash('sha256').update(token).digest('hex')
  await db.query(
    `INSERT INTO auth_sessions (user_id, token_hash, expires_at)
     VALUES ($1, $2, NOW() + interval '1 hour')`,
    [userId, tokenHash],
  )
  return `session=${token}`
}

async function createProject(name, role = 'manager') {
  const { response, data } = await request('/api/projects', {
    method: 'POST',
    role,
    body: { name, status: 'planning' },
  })
  assert.equal(response.status, 201, `Project create failed: ${data.message ?? response.status}`)
  projectIds.push(Number(data.project.id))
  return Number(data.project.id)
}

async function createAllocation(employeeId, projectId, weekStart, hours = 1, role = 'manager') {
  const result = await request('/api/allocations', {
    method: 'POST',
    role,
    body: {
      employee_id: employeeId,
      project_id: projectId,
      allocation_hours: hours,
      week_start: weekStart,
    },
  })
  if (result.data.allocation?.id) allocationIds.add(Number(result.data.allocation.id))
  return result
}

async function cleanup() {
  const ids = Array.from(tenantIds)
  if (ids.length === 0) return
  await db.query('BEGIN')
  try {
    await db.query('DELETE FROM notifications WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM auth_sessions WHERE user_id IN (SELECT id FROM users WHERE tenant_id = ANY($1::integer[]))', [ids])
    await db.query('DELETE FROM allocations WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM leaves WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM holidays WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM capacity_alert_resolutions WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM overload_rules WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM employee_skills WHERE employee_id IN (SELECT id FROM employees WHERE tenant_id = ANY($1::integer[]))', [ids])
    await db.query('DELETE FROM users WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM projects WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM employees WHERE tenant_id = ANY($1::integer[])', [ids])
    await db.query('DELETE FROM tenants WHERE id = ANY($1::integer[])', [ids])
    await db.query('COMMIT')
  } catch (error) {
    await db.query('ROLLBACK')
    throw error
  }
}

try {
  const health = await fetch(new URL('/api/health', baseUrl))
  assert.equal(health.ok, true, 'Local application health endpoint is unavailable.')

  const tenant = await db.query(
    `INSERT INTO tenants (name) VALUES ($1) RETURNING id`,
    [prefix],
  )
  tenantId = Number(tenant.rows[0].id)
  tenantIds.add(tenantId)
  const manager = await db.query(
    `INSERT INTO users (tenant_id, name, email, password_hash, role, status)
     VALUES ($1, 'Capacity Test Manager', $2, 'unused-test-hash', 'Admin', 'Active')
     RETURNING id`,
    [tenantId, `${prefix}_manager@example.invalid`],
  )
  managerCookie = await createSession(Number(manager.rows[0].id))

  const emptyWeek = futureMonday(2)
  const [emptyEmployees, emptyProjects, emptyAllocations, emptyLeaves, emptyHolidays, emptyForecast] = await Promise.all([
    request(`/api/employees?week_start=${emptyWeek}`),
    request('/api/projects'),
    request('/api/allocations'),
    request('/api/leaves'),
    request('/api/holidays'),
    request(`/api/capacity?start_date=${emptyWeek}&weeks=12`),
  ])
  assert.equal(emptyEmployees.response.status, 200)
  assert.deepEqual(emptyEmployees.data.employees, [])
  assert.equal(emptyProjects.response.status, 200)
  assert.deepEqual(emptyProjects.data.projects, [])
  assert.equal(emptyAllocations.response.status, 200)
  assert.deepEqual(emptyAllocations.data.allocations, [])
  assert.equal(emptyLeaves.response.status, 200)
  assert.deepEqual(emptyLeaves.data.leaves, [])
  assert.equal(emptyHolidays.response.status, 200)
  assert.deepEqual(emptyHolidays.data.holidays, [])
  assert.equal(emptyForecast.response.status, 200)
  assert.equal(emptyForecast.data.weeks, 12)
  assert.deepEqual(emptyForecast.data.forecast, [])

  const secondaryTenant = await db.query(
    `INSERT INTO tenants (name) VALUES ($1) RETURNING id`,
    [`${prefix}_secondary`],
  )
  const secondaryTenantId = Number(secondaryTenant.rows[0].id)
  tenantIds.add(secondaryTenantId)
  const secondaryManager = await db.query(
    `INSERT INTO users (tenant_id, name, email, password_hash, role, status)
     VALUES ($1, 'Capacity Test Secondary Manager', $2, 'unused-test-hash', 'Admin', 'Active')
     RETURNING id`,
    [secondaryTenantId, `${prefix}_secondary_manager@example.invalid`],
  )
  secondaryManagerCookie = await createSession(Number(secondaryManager.rows[0].id))
  const secondaryEmployee = await request('/api/employees', {
    method: 'POST',
    role: 'other-manager',
    body: { name: 'Capacity Test Secondary Employee', role: 'Engineer', department: 'Other Test', weekly_capacity: 40 },
  })
  assert.equal(secondaryEmployee.response.status, 201)
  secondaryEmployeeId = Number(secondaryEmployee.data.employee.id)
  secondaryProjectId = await createProject(`${prefix}_secondary_project`, 'other-manager')
  const secondaryWeek = futureMonday(2)
  const secondaryBooking = await createAllocation(
    secondaryEmployeeId,
    secondaryProjectId,
    secondaryWeek,
    1,
    'other-manager',
  )
  assert.equal(secondaryBooking.response.status, 201)

  const primaryTenantEmployees = await request(`/api/employees?week_start=${secondaryWeek}`)
  const primaryTenantProjects = await request('/api/projects')
  const primaryTenantAllocations = await request(`/api/allocations?week_start=${secondaryWeek}`)
  const foreignEmployeeRead = await request(`/api/employees/${secondaryEmployeeId}`)
  const foreignAllocationAttempt = await request('/api/allocations', {
    method: 'POST',
    body: {
      employee_id: secondaryEmployeeId,
      project_id: secondaryProjectId,
      allocation_hours: 1,
      week_start: secondaryWeek,
    },
  })
  assert.ok(primaryTenantEmployees.data.employees.every((employee) => Number(employee.id) !== secondaryEmployeeId))
  assert.ok(primaryTenantProjects.data.projects.every((project) => Number(project.id) !== secondaryProjectId))
  assert.ok(primaryTenantAllocations.data.allocations.every((allocation) => Number(allocation.employee_id) !== secondaryEmployeeId))
  assert.equal(foreignEmployeeRead.response.status, 404)
  assert.equal(foreignAllocationAttempt.response.status, 404)

  const employeeResponse = await request('/api/employees', {
    method: 'POST',
    body: { name: 'Capacity Test Employee', role: 'Engineer', department: 'Test', weekly_capacity: 40 },
  })
  assert.equal(employeeResponse.response.status, 201, `Employee create failed: ${employeeResponse.data.message ?? employeeResponse.response.status}`)
  primaryEmployeeId = Number(employeeResponse.data.employee.id)
  const member = await db.query(
    `INSERT INTO users (tenant_id, employee_id, name, email, password_hash, role, status)
     VALUES ($1, $2, 'Capacity Test Member', $3, 'unused-test-hash', 'Team Member', 'Active')
     RETURNING id`,
    [tenantId, primaryEmployeeId, `${prefix}_member@example.invalid`],
  )
  memberCookie = await createSession(Number(member.rows[0].id))

  const employeeRead = await request(`/api/employees?week_start=${futureMonday(2)}`)
  assert.equal(employeeRead.response.status, 200)
  assert.ok(employeeRead.data.employees.some((employee) => Number(employee.id) === primaryEmployeeId))

  const primaryProjectId = await createProject(`${prefix}_primary`)
  const projectRefresh = await request('/api/projects')
  assert.ok(projectRefresh.data.projects.some((project) => Number(project.id) === primaryProjectId))
  const rangeStart = addDays(futureMonday(3), 3)
  const rangeEnd = addDays(futureMonday(3), 9)
  const rangeResult = await request('/api/allocations', {
    method: 'POST',
    body: {
      employee_id: primaryEmployeeId,
      project_id: primaryProjectId,
      allocation_hours: 8,
      start_date: rangeStart,
      end_date: rangeEnd,
    },
  })
  assert.equal(rangeResult.response.status, 201, `Range allocation failed: ${rangeResult.data.message ?? rangeResult.response.status}`)
  assert.equal(rangeResult.data.allocations.length, 2)
  assert.deepEqual(
    rangeResult.data.allocations.map((allocation) => Number(allocation.allocation_hours)),
    [3.2, 4.8],
  )
  for (const allocation of rangeResult.data.allocations) allocationIds.add(Number(allocation.id))
  const persistedRange = await request(`/api/allocations?week_start=${futureMonday(3)}`)
  assert.ok(persistedRange.data.allocations.some((allocation) => Number(allocation.employee_id) === primaryEmployeeId))
  const forecast = await request(`/api/capacity?start_date=${futureMonday(3)}&weeks=12`)
  assert.equal(forecast.response.status, 200)
  assert.equal(forecast.data.weeks, 12)
  assert.equal(new Set(forecast.data.forecast.map((row) => row.week_start)).size, 12)

  const firstRangeAllocation = rangeResult.data.allocations[0]
  const editResult = await request(`/api/allocations/${firstRangeAllocation.id}`, {
    method: 'PUT',
    body: {
      employee_id: primaryEmployeeId,
      project_id: primaryProjectId,
      allocation_hours: 4,
      week_start: firstRangeAllocation.week_start,
    },
  })
  assert.equal(editResult.response.status, 200, `Allocation edit failed: ${editResult.data.message ?? editResult.response.status}`)
  const editedAllocationRefresh = await request(`/api/allocations?week_start=${futureMonday(3)}`)
  assert.equal(
    Number(editedAllocationRefresh.data.allocations.find((allocation) => Number(allocation.id) === Number(firstRangeAllocation.id))?.allocation_hours),
    4,
  )
  const deleteResult = await request(`/api/allocations/${rangeResult.data.allocations[1].id}`, { method: 'DELETE' })
  assert.equal(deleteResult.response.status, 200, `Allocation delete failed: ${deleteResult.data.message ?? deleteResult.response.status}`)
  const refreshed = await request(`/api/allocations?week_start=${addDays(futureMonday(3), 7)}`)
  assert.equal(refreshed.data.allocations.length, 0)

  const noSaveWeek = futureMonday(4)
  const beforePreview = await request(`/api/allocations?week_start=${noSaveWeek}`)
  const preview = await request('/api/allocations/preview', {
    method: 'POST',
    body: {
      employee_id: primaryEmployeeId,
      project_id: primaryProjectId,
      allocation_hours: 40,
      week_start: noSaveWeek,
    },
  })
  assert.equal(preview.response.status, 200)
  assert.equal(preview.data.can_allocate, true)
  const afterPreview = await request(`/api/allocations?week_start=${noSaveWeek}`)
  assert.equal(afterPreview.data.allocations.length, beforePreview.data.allocations.length)

  const memberWrite = await request('/api/allocations', {
    method: 'POST',
    role: 'member',
    body: {
      employee_id: primaryEmployeeId,
      project_id: primaryProjectId,
      allocation_hours: 1,
      week_start: noSaveWeek,
    },
  })
  assert.equal(memberWrite.response.status, 403)
  const invalidWeek = await request('/api/allocations', {
    method: 'POST',
    body: {
      employee_id: primaryEmployeeId,
      project_id: primaryProjectId,
      allocation_hours: 1,
      week_start: addDays(noSaveWeek, 1),
    },
  })
  assert.equal(invalidWeek.response.status, 400)

  const impactWeek = futureMonday(5)
  const impactProject = await createProject(`${prefix}_impact`)
  const initialAllocation = await createAllocation(primaryEmployeeId, impactProject, impactWeek, 40)
  assert.equal(initialAllocation.response.status, 201)
  const leave = await request('/api/leaves', {
    method: 'POST',
    role: 'member',
    body: {
      type: 'Annual',
      start_date: impactWeek,
      end_date: impactWeek,
      duration: 'Full day',
      reason: 'Capacity integration check',
    },
  })
  assert.equal(leave.response.status, 201, `Leave create failed: ${leave.data.message ?? leave.response.status}`)
  leaveIds.push(Number(leave.data.leave.id))
  const pendingCapacity = await request(`/api/employees?week_start=${impactWeek}`)
  assert.equal(Number(pendingCapacity.data.employees[0].effective_capacity), 40)
  const approval = await request(`/api/leaves/${leave.data.leave.id}`, {
    method: 'PATCH',
    body: { status: 'approved' },
  })
  assert.equal(approval.response.status, 200)
  assert.equal(Number(approval.data.capacity_overloads[0].overallocated_hours), 8)
  const leaveRefresh = await request('/api/leaves')
  assert.ok(leaveRefresh.data.leaves.some((row) => Number(row.id) === Number(leave.data.leave.id)))

  const holidayDate = addDays(impactWeek, 1)
  const holiday = await request('/api/holidays', {
    method: 'POST',
    body: { name: `${prefix}_holiday`, holiday_date: holidayDate, hours_per_day: 8 },
  })
  assert.equal(holiday.response.status, 201, `Holiday create failed: ${holiday.data.message ?? holiday.response.status}`)
  holidayIds.push(Number(holiday.data.holiday.id))
  assert.equal(Number(holiday.data.capacity_overloads[0].overallocated_hours), 16)
  const holidayRefresh = await request('/api/holidays')
  assert.ok(holidayRefresh.data.holidays.some((row) => Number(row.id) === Number(holiday.data.holiday.id)))
  const holidayEdit = await request(`/api/holidays/${holiday.data.holiday.id}`, {
    method: 'PATCH',
    body: { name: `${prefix}_holiday`, holiday_date: holidayDate, hours_per_day: 4 },
  })
  assert.equal(holidayEdit.response.status, 200)
  assert.equal(Number(holidayEdit.data.capacity_overloads[0].overallocated_hours), 12)
  const holidayDelete = await request(`/api/holidays/${holiday.data.holiday.id}`, { method: 'DELETE' })
  assert.equal(holidayDelete.response.status, 200)
  assert.equal(Number(holidayDelete.data.capacity_overloads[0].overallocated_hours), 8)
  const restoredHoliday = await request('/api/holidays', {
    method: 'POST',
    body: { name: `${prefix}_holiday`, holiday_date: holidayDate, hours_per_day: 8 },
  })
  assert.equal(restoredHoliday.response.status, 201)
  holidayIds.push(Number(restoredHoliday.data.holiday.id))
  assert.equal(Number(restoredHoliday.data.capacity_overloads[0].overallocated_hours), 16)

  const capacityReduction = await request(`/api/employees/${primaryEmployeeId}`, {
    method: 'PUT',
    body: {
      name: 'Capacity Test Employee',
      role: 'Engineer',
      department: 'Test',
      weekly_capacity: 20,
    },
  })
  assert.equal(capacityReduction.response.status, 200)
  assert.equal(Number(capacityReduction.data.capacity_overloads[0].overallocated_hours), 28)
  const adjusted = await request(`/api/employees?week_start=${impactWeek}`)
  assert.equal(Number(adjusted.data.employees[0].effective_capacity), 12)
  const fittingEdit = await request(`/api/allocations/${initialAllocation.data.allocation.id}`, {
    method: 'PUT',
    body: {
      employee_id: primaryEmployeeId,
      project_id: impactProject,
      allocation_hours: 12,
      week_start: impactWeek,
    },
  })
  assert.equal(fittingEdit.response.status, 200)
  const overbook = await createAllocation(primaryEmployeeId, primaryProjectId, impactWeek, 1)
  assert.equal(overbook.response.status, 409)
  assert.equal(Number(overbook.data.current_hours), 12)
  assert.equal(Number(overbook.data.available_hours), 0)
  assert.equal(overbook.data.employee_id, primaryEmployeeId)
  assert.equal(overbook.data.week_start, impactWeek)
  await request(`/api/allocations/${initialAllocation.data.allocation.id}`, { method: 'DELETE' })

  const concurrentEmployee = await request('/api/employees', {
    method: 'POST',
    body: { name: 'Capacity Load Employee', role: 'Engineer', department: 'Test', weekly_capacity: 40 },
  })
  assert.equal(concurrentEmployee.response.status, 201)
  concurrentEmployeeId = Number(concurrentEmployee.data.employee.id)
  const concurrentProjects = await Promise.all(
    Array.from({ length: 50 }, (_, index) => createProject(`${prefix}_load_${index}`)),
  )
  const loadWeek = futureMonday(6)
  const repeatCount = Number(process.env.PORTFOLIOIQ_CAPACITY_REPEAT_COUNT ?? 100)
  assert.ok(Number.isInteger(repeatCount) && repeatCount >= 1 && repeatCount <= 1000)
  let concurrencySummary = { repeats: repeatCount, successful: 0, conflicts: 0, invariantViolations: 0 }

  for (let iteration = 0; iteration < repeatCount; iteration += 1) {
    const results = await Promise.all(
      concurrentProjects.map((projectId) => createAllocation(concurrentEmployeeId, projectId, loadWeek, 1)),
    )
    const successful = results.filter((result) => result.response.status === 201 || result.response.status === 200)
    const conflicts = results.filter((result) => result.response.status === 409)
    assert.equal(successful.length, 40, `Repeat ${iteration + 1} accepted ${successful.length} conflicting bookings.`)
    assert.equal(conflicts.length, 10, `Repeat ${iteration + 1} rejected ${conflicts.length} bookings instead of 10.`)
    for (const result of results) {
      assert.ok([200, 201, 409].includes(result.response.status), `Unexpected booking status ${result.response.status}`)
      if (result.data.allocation?.id) allocationIds.add(Number(result.data.allocation.id))
      if (result.response.status === 409) {
        assert.equal(result.data.employee_id, concurrentEmployeeId)
        assert.equal(result.data.week_start, loadWeek)
        assert.equal(Number(result.data.available_hours), 0)
      }
    }

    const saved = await request(`/api/allocations?week_start=${loadWeek}`)
    const ownRows = saved.data.allocations.filter((row) => Number(row.employee_id) === concurrentEmployeeId)
    const total = ownRows.reduce((sum, row) => sum + Number(row.allocation_hours), 0)
    if (total > 40 || ownRows.length !== 40) concurrencySummary.invariantViolations += 1
    assert.equal(total, 40, `Repeat ${iteration + 1} left ${total} hours booked instead of 40.`)
    assert.equal(ownRows.length, 40)
    concurrencySummary.successful += successful.length
    concurrencySummary.conflicts += conflicts.length

    const ids = successful.map((result) => Number(result.data.allocation.id))
    if (ids.length > 0) {
      await db.query(
        'DELETE FROM allocations WHERE tenant_id = $1 AND id = ANY($2::integer[])',
        [tenantId, ids],
      )
      for (const id of ids) allocationIds.delete(id)
    }
  }

  assert.equal(concurrencySummary.invariantViolations, 0)
  console.log(JSON.stringify({
    emptyTenantState: 'passed',
    tenantIsolation: 'passed',
    apiPersistence: 'passed',
    rangeEditDelete: 'passed',
    capacityChangeWarnings: 'passed',
    permissionsAndValidation: 'passed',
    concurrency: concurrencySummary,
  }))
} finally {
  try {
    await cleanup()
    console.log('Isolated Capacity integration records cleaned up.')
  } finally {
    await db.end()
  }
}
