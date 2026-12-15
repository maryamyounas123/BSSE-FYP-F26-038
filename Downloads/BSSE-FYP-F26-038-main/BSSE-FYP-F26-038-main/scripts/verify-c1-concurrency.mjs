#!/usr/bin/env node
import pg from 'pg'

const { Pool } = pg

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '')
const COOKIE = process.env.TENANT_A_ADMIN_COOKIE || ''
const TENANT_ID = Number(process.env.TEST_TENANT_ID || 43)
const RUNS = Number(process.env.CONCURRENCY_RUNS || 1000)
const PARALLEL = Number(process.env.CONCURRENCY_PARALLEL || 50)
const DATABASE_URL = process.env.DATABASE_URL

if (!DATABASE_URL) {
  console.error('DATABASE_URL is missing in .env')
  process.exit(1)
}

function nextMondayIso(weeksAhead = 8) {
  const now = new Date()
  const day = now.getUTCDay()
  const diff = (day + 6) % 7
  now.setUTCDate(now.getUTCDate() - diff + weeksAhead * 7)
  return now.toISOString().slice(0, 10)
}

async function runWithTenant(pool, tenantId, fn) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [String(tenantId)])
    const res = await fn(client)
    await client.query('COMMIT')
    return res
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

async function runDbConcurrencyStress(pool) {
  console.log(`\n--- 1. DB Atomic Row-Lock Stress Test (${RUNS} runs x ${PARALLEL} parallel bookings) ---`)

  const seed = await runWithTenant(pool, TENANT_ID, (client) =>
    client.query(
      `SELECT e.tenant_id, e.id AS employee_id, e.weekly_capacity, p.id AS project_id
       FROM employees e
       JOIN projects p ON p.tenant_id = e.tenant_id
       WHERE e.tenant_id = $1 AND e.weekly_capacity >= 20
       LIMIT 1`,
      [TENANT_ID]
    )
  )

  if (seed.rowCount === 0) {
    throw new Error(`No employee/project found for tenant_id=${TENANT_ID}. Set TEST_TENANT_ID if different.`)
  }

  const { tenant_id: tenantId, employee_id: employeeId, project_id: projectId } = seed.rows[0]
  const capacity = Number(seed.rows[0].weekly_capacity)
  const testWeek = nextMondayIso(14)

  await runWithTenant(pool, tenantId, (client) =>
    client.query(
      `DELETE FROM allocations WHERE tenant_id = $1 AND employee_id = $2 AND week_start = $3`,
      [tenantId, employeeId, testWeek]
    )
  )

  let violations = 0
  let totalAccepted = 0
  let totalRejected = 0

  for (let run = 1; run <= RUNS; run++) {
    const attemptHours = Math.min(10, Math.floor(capacity / 4) || 5)

    const attempts = Array.from({ length: PARALLEL }, async () => {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [String(tenantId)])

        // Person-level row lock
        const emp = await client.query(
          `SELECT weekly_capacity FROM employees WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
          [employeeId, tenantId]
        )
        const maxCap = Number(emp.rows[0].weekly_capacity)

        const bookedRes = await client.query(
          `SELECT COALESCE(SUM(allocation_hours), 0) AS booked
           FROM allocations
           WHERE tenant_id = $1 AND employee_id = $2 AND week_start = $3`,
          [tenantId, employeeId, testWeek]
        )
        const booked = Number(bookedRes.rows[0].booked)

        if (booked + attemptHours > maxCap) {
          await client.query('ROLLBACK')
          return false
        }

        await client.query(
          `INSERT INTO allocations (tenant_id, employee_id, project_id, allocation_hours, week_start)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (tenant_id, employee_id, project_id, week_start)
           DO UPDATE SET allocation_hours = allocations.allocation_hours + EXCLUDED.allocation_hours`,
          [tenantId, employeeId, projectId, attemptHours, testWeek]
        )

        await client.query('COMMIT')
        return true
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {})
        throw err
      } finally {
        client.release()
      }
    })

    const results = await Promise.all(attempts)
    const accepted = results.filter(Boolean).length
    const rejected = PARALLEL - accepted
    totalAccepted += accepted
    totalRejected += rejected

    const verify = await runWithTenant(pool, tenantId, (client) =>
      client.query(
        `SELECT COALESCE(SUM(allocation_hours), 0) AS total_booked
         FROM allocations
         WHERE tenant_id = $1 AND employee_id = $2 AND week_start = $3`,
        [tenantId, employeeId, testWeek]
      )
    )
    const totalBooked = Number(verify.rows[0].total_booked)

    if (totalBooked > capacity) {
      violations++
      console.error(`[VIOLATION] Run ${run}: booked=${totalBooked}h > capacity=${capacity}h`)
    }

    await runWithTenant(pool, tenantId, (client) =>
      client.query(
        `DELETE FROM allocations WHERE tenant_id = $1 AND employee_id = $2 AND week_start = $3`,
        [tenantId, employeeId, testWeek]
      )
    )

    if (run % 10 === 0) {
      console.log(`  Progress: ${run}/${RUNS} runs completed | violations=${violations}`)
    }
  }

  console.log(
    `DB Stress Result: ${RUNS} runs (${RUNS * PARALLEL} parallel attempts) -> accepted=${totalAccepted}, rejected=${totalRejected}, violations=${violations}`
  )
  return violations
}

async function runLiveApiBurst(pool) {
  console.log(`\n--- 2. Live API /api/allocations Burst (${PARALLEL} parallel HTTP requests) ---`)
  if (!COOKIE) {
    console.log('Skipping HTTP burst (TENANT_A_ADMIN_COOKIE not set).')
    return 0
  }

  const [empRes, projRes] = await Promise.all([
    fetch(`${BASE_URL}/api/employees`, { headers: { Cookie: COOKIE } }).then((r) => r.json()),
    fetch(`${BASE_URL}/api/projects`, { headers: { Cookie: COOKIE } }).then((r) => r.json()),
  ])

  const employee = (empRes.employees || []).find((e) => Number(e.weekly_capacity) >= 20)
  const project = (projRes.projects || [])[0]
  if (!employee || !project) {
    console.log('Skipping HTTP burst (no employee/project returned).')
    return 0
  }

  const testWeek = nextMondayIso(15)
  const cap = Number(employee.weekly_capacity)
  const chunk = Math.min(10, Math.floor(cap / 4) || 5)

  await runWithTenant(pool, TENANT_ID, (client) =>
    client.query(
      `DELETE FROM allocations WHERE tenant_id = $1 AND employee_id = $2 AND week_start = $3`,
      [TENANT_ID, employee.id, testWeek]
    )
  )

  const responses = await Promise.all(
    Array.from({ length: PARALLEL }, () =>
      fetch(`${BASE_URL}/api/allocations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: COOKIE,
          Origin: BASE_URL,
        },
        body: JSON.stringify({
          employee_id: Number(employee.id),
          project_id: Number(project.id),
          allocation_hours: chunk,
          week_start: testWeek,
        }),
      })
    )
  )

  const statuses = responses.map((r) => r.status)
  const okCount = statuses.filter((s) => s === 200 || s === 201).length
  const conflictCount = statuses.filter((s) => s === 409).length
  const otherCount = PARALLEL - okCount - conflictCount

  const check = await runWithTenant(pool, TENANT_ID, (client) =>
    client.query(
      `SELECT COALESCE(SUM(allocation_hours), 0) AS total_booked
       FROM allocations
       WHERE tenant_id = $1 AND employee_id = $2 AND week_start = $3`,
      [TENANT_ID, employee.id, testWeek]
    )
  )
  const finalBooked = Number(check.rows[0].total_booked)

  await runWithTenant(pool, TENANT_ID, (client) =>
    client.query(
      `DELETE FROM allocations WHERE tenant_id = $1 AND employee_id = $2 AND week_start = $3`,
      [TENANT_ID, employee.id, testWeek]
    )
  )

  const apiViolation = finalBooked > cap || otherCount > 0 ? 1 : 0
  console.log(
    `API Burst Result: 200/201=${okCount}, 409_Conflict=${conflictCount}, other=${otherCount}, final_booked=${finalBooked}h/${cap}h, violations=${apiViolation}`
  )
  return apiViolation
}

(async () => {
  const pool = new Pool({ connectionString: DATABASE_URL, max: 20 })
  try {
    const dbViolations = await runDbConcurrencyStress(pool)
    const apiViolations = await runLiveApiBurst(pool)
    const totalViolations = dbViolations + apiViolations
    console.log(`\n=== C1 Concurrency Verification Summary: ${totalViolations} violations ===`)
    if (totalViolations > 0) process.exit(1)
  } finally {
    await pool.end()
  }
})()