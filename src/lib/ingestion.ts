import { decryptSecret } from '@/lib/crypto'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { mondayOfDate, getCapacitySnapshots, lockEmployeesByIds } from '@/lib/capacity'

export type ImportDataset = 'projects' | 'employees' | 'allocations'
export type ImportMode = 'dry_run' | 'commit'

export type RowError = {
  row: number
  identifier: string
  message: string
}

export type IngestionResult = {
  runId: number | null
  sourceType: 'csv' | 'jira'
  dataset: ImportDataset | 'jira_bundle'
  mode: ImportMode
  status: 'completed' | 'partial' | 'failed' | 'preview'
  totalRows: number
  insertedCount: number
  updatedCount: number
  failedCount: number
  errors: RowError[]
  previewRows: Array<Record<string, unknown>>
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function normalizeDate(value: unknown): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (iso) {
    const y = Number(iso[1]), m = Number(iso[2]), d = Number(iso[3])
    return isValidYmd(y, m, d) ? raw : null
  }
  const slash = raw.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/)
  if (slash) {
    const m = Number(slash[1]), d = Number(slash[2]), y = Number(slash[3])
    if (!isValidYmd(y, m, d)) return null
    return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
  }
  return null
}

function cleanText(value: unknown): string {
  return String(value ?? '').trim()
}

async function persistImportRowErrors(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  tenantId: number,
  runId: number,
  errors: RowError[],
) {
  for (const err of errors.slice(0, 100)) {
    await client.query('SAVEPOINT sp_row_err')
    try {
      await client.query(
        `INSERT INTO import_row_error (tenant_id, import_run_id, row_number, raw_data, error_message)
         VALUES ($1, $2, $3, $4::jsonb, $5)`,
        [tenantId, runId, err.row, JSON.stringify({ identifier: err.identifier }), err.message],
      )
      await client.query('RELEASE SAVEPOINT sp_row_err')
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT sp_row_err').catch(() => undefined)
    }
  }
}

export async function runCsvIngestion(params: {
  tenantId: number
  actorId: number
  dataset: ImportDataset
  mode: ImportMode
  fileName?: string
  rows: Array<Record<string, unknown>>
}): Promise<IngestionResult> {
  const { tenantId, actorId, dataset, mode, fileName, rows } = params

  return await runWithTenantDbContext(tenantId, async () => {
    const errors: RowError[] = []
    const previewRows: Array<Record<string, unknown>> = []
    const dryRunBooked = new Map<string, number>()
    const insertedIds: number[] = []
    let insertedCount = 0
    let updatedCount = 0

    const client = await pool.connect()
    try {
      await client.query('BEGIN')

      const existingProjectsRes = await client.query(
        `SELECT id, LOWER(TRIM(name)) AS key, name FROM projects WHERE tenant_id = $1`,
        [tenantId],
      )
      const projectMap = new Map<string, { id: number; name: string }>(
        existingProjectsRes.rows.map((r) => [String(r.key), { id: Number(r.id), name: String(r.name) }]),
      )

      const existingEmployeesRes = await client.query(
        `SELECT id, LOWER(TRIM(name)) AS key, name FROM employees WHERE tenant_id = $1`,
        [tenantId],
      )
      const employeeMap = new Map<string, { id: number; name: string }>(
        existingEmployeesRes.rows.map((r) => [String(r.key), { id: Number(r.id), name: String(r.name) }]),
      )

      if (dataset === 'allocations' && mode === 'commit') {
        const targetEmpIds: number[] = []
        for (const raw of rows) {
          const emp = employeeMap.get(cleanText(raw?.employee_name).toLowerCase())
          if (emp && emp.id > 0) targetEmpIds.push(emp.id)
        }
        await lockEmployeesByIds(client, tenantId, targetEmpIds)
      }

      for (let i = 0; i < rows.length; i++) {
        const rowNum = i + 2
        const raw = rows[i] ?? {}

        if (dataset === 'projects') {
          const name = cleanText(raw.name)
          const startDate = normalizeDate(raw.start_date)
          const endDate = normalizeDate(raw.end_date)
          const budgetRaw = cleanText(raw.budget)
          const statusProvided = cleanText(raw.status)
          const statusRaw = (statusProvided || 'planning').toLowerCase()
          const allowedStatuses = ['planning', 'active', 'completed', 'on-hold']

          if (!name) {
            errors.push({ row: rowNum, identifier: '(blank)', message: 'Project name is required.' })
            continue
          }
          if (cleanText(raw.start_date) && !startDate) {
            errors.push({ row: rowNum, identifier: name, message: 'Invalid start_date format (expected YYYY-MM-DD).' })
            continue
          }
          if (cleanText(raw.end_date) && !endDate) {
            errors.push({ row: rowNum, identifier: name, message: 'Invalid end_date format (expected YYYY-MM-DD).' })
            continue
          }
          if (startDate && endDate && endDate < startDate) {
            errors.push({ row: rowNum, identifier: name, message: 'end_date cannot be before start_date.' })
            continue
          }
          if (budgetRaw && (!Number.isFinite(Number(budgetRaw)) || Number(budgetRaw) < 0)) {
            errors.push({ row: rowNum, identifier: name, message: 'budget must be a non-negative number.' })
            continue
          }
          if (!allowedStatuses.includes(statusRaw)) {
            errors.push({ row: rowNum, identifier: name, message: 'status must be planning, active, completed, or on-hold.' })
            continue
          }

          const key = name.toLowerCase()
          const existing = projectMap.get(key)
          const action = existing ? 'update' : 'insert'
          const budget = budgetRaw ? Number(budgetRaw) : null

          if (previewRows.length < 25) {
            previewRows.push({ row: rowNum, action, name, start_date: startDate, end_date: endDate, budget, status: statusRaw })
          }

          if (mode === 'commit') {
            if (existing) {
              await client.query(
                `UPDATE projects
                 SET start_date = COALESCE($1::date, start_date),
                     end_date = COALESCE($2::date, end_date),
                     budget = COALESCE($3::numeric, budget),
                     status = CASE WHEN $7::boolean THEN $4 ELSE status END
                 WHERE id = $5 AND tenant_id = $6`,
                [startDate, endDate, budget, statusRaw, existing.id, tenantId, Boolean(statusProvided)],
              )
              updatedCount++
            } else {
              const ins = await client.query(
                `INSERT INTO projects (tenant_id, name, start_date, end_date, budget, status)
                 VALUES ($1, $2, $3::date, $4::date, $5::numeric, $6)
                 RETURNING id`,
                [tenantId, name, startDate, endDate, budget, statusRaw],
              )
              const newId = Number(ins.rows[0].id)
              projectMap.set(key, { id: newId, name })
              insertedIds.push(newId)
              insertedCount++
            }
          } else {
            if (existing) updatedCount++
            else {
              projectMap.set(key, { id: -1, name })
              insertedCount++
            }
          }
        } else if (dataset === 'employees') {
          const name = cleanText(raw.name)
          const roleProvided = cleanText(raw.role)
          const deptProvided = cleanText(raw.department)
          const role = roleProvided || 'Team Member'
          const department = deptProvided || 'Engineering'
          const capRaw = cleanText(raw.weekly_capacity)
          const weeklyCapacity = capRaw ? Number(capRaw) : 40

          if (!name) {
            errors.push({ row: rowNum, identifier: '(blank)', message: 'Employee name is required.' })
            continue
          }
          if (!Number.isInteger(weeklyCapacity) || weeklyCapacity < 1 || weeklyCapacity > 168) {
            errors.push({ row: rowNum, identifier: name, message: 'weekly_capacity must be an integer between 1 and 168.' })
            continue
          }

          const key = name.toLowerCase()
          const existing = employeeMap.get(key)
          const action = existing ? 'update' : 'insert'

          if (previewRows.length < 25) {
            previewRows.push({ row: rowNum, action, name, role, department, weekly_capacity: weeklyCapacity })
          }

          if (mode === 'commit') {
            if (existing) {
              await client.query(
                `UPDATE employees
                 SET role = CASE WHEN $6::boolean THEN $1 ELSE role END,
                     department = CASE WHEN $7::boolean THEN $2 ELSE department END,
                     weekly_capacity = CASE WHEN $8::boolean THEN $3 ELSE weekly_capacity END
                 WHERE id = $4 AND tenant_id = $5`,
                [role, department, weeklyCapacity, existing.id, tenantId, Boolean(roleProvided), Boolean(deptProvided), Boolean(capRaw)],
              )
              updatedCount++
            } else {
              const ins = await client.query(
                `INSERT INTO employees (tenant_id, name, role, department, weekly_capacity)
                 VALUES ($1, $2, $3, $4, $5)
                 RETURNING id`,
                [tenantId, name, role, department, weeklyCapacity],
              )
              const newId = Number(ins.rows[0].id)
              employeeMap.set(key, { id: newId, name })
              insertedIds.push(newId)
              insertedCount++
            }
          } else {
            if (existing) updatedCount++
            else {
              employeeMap.set(key, { id: -1, name })
              insertedCount++
            }
          }
        } else if (dataset === 'allocations') {
          const employeeName = cleanText(raw.employee_name)
          const projectName = cleanText(raw.project_name)
          const rawWeek = normalizeDate(raw.week_start)
          const hours = Number(cleanText(raw.allocation_hours))

          if (!employeeName || !projectName) {
            errors.push({ row: rowNum, identifier: `${employeeName || '?'} / ${projectName || '?'}`, message: 'employee_name and project_name are required.' })
            continue
          }
          if (!rawWeek) {
            errors.push({ row: rowNum, identifier: `${employeeName} -> ${projectName}`, message: 'week_start must be a valid date (YYYY-MM-DD).' })
            continue
          }
          const weekStart = mondayOfDate(rawWeek)
          if (!Number.isFinite(hours) || hours <= 0 || hours > 40) {
            errors.push({ row: rowNum, identifier: `${employeeName} -> ${projectName}`, message: 'allocation_hours must be greater than 0 and at most 40.' })
            continue
          }

          const emp = employeeMap.get(employeeName.toLowerCase())
          const proj = projectMap.get(projectName.toLowerCase())
          if (!emp) {
            errors.push({ row: rowNum, identifier: employeeName, message: `Employee "${employeeName}" not found in workspace.` })
            continue
          }
          if (!proj) {
            errors.push({ row: rowNum, identifier: projectName, message: `Project "${projectName}" not found in workspace.` })
            continue
          }

          const existingAlloc = emp.id > 0 && proj.id > 0
            ? await client.query(
                `SELECT id, allocation_hours FROM allocations
                 WHERE tenant_id = $1 AND employee_id = $2 AND project_id = $3 AND week_start = $4::date
                 LIMIT 1`,
                [tenantId, emp.id, proj.id, weekStart],
              )
            : { rows: [] }

          const isUpdate = existingAlloc.rows.length > 0
          const prevProjectHours = isUpdate ? Number(existingAlloc.rows[0].allocation_hours ?? 0) : 0

          if (emp.id > 0) {
            const [snap] = await getCapacitySnapshots(client, tenantId, [weekStart], [emp.id])
            if (snap) {
              const dryKey = `${emp.id}::${weekStart}`
              const batchExtra = mode === 'dry_run' ? (dryRunBooked.get(dryKey) ?? 0) : 0
              const otherBooked = Math.max(0, snap.booked_hours - prevProjectHours) + batchExtra
              const maxAllowed = Math.max(0, snap.effective_capacity - otherBooked)
              if (hours > maxAllowed + 0.001) {
                errors.push({
                  row: rowNum,
                  identifier: `${emp.name} -> ${proj.name} (${weekStart})`,
                  message: `Exceeds effective weekly capacity (${hours}h requested, ${maxAllowed}h available after ${otherBooked}h booked and ${snap.leave_holiday_deduction}h leave/holiday).`,
                })
                continue
              }
            }
          }

          if (previewRows.length < 25) {
            previewRows.push({
              row: rowNum,
              action: isUpdate ? 'update' : 'insert',
              employee_name: emp.name,
              project_name: proj.name,
              week_start: weekStart,
              allocation_hours: hours,
            })
          }

          if (mode === 'commit') {
            if (isUpdate) {
              await client.query(
                `UPDATE allocations SET allocation_hours = $1 WHERE id = $2 AND tenant_id = $3`,
                [hours, Number(existingAlloc.rows[0].id), tenantId],
              )
              updatedCount++
            } else {
              const ins = await client.query(
                `INSERT INTO allocations (tenant_id, employee_id, project_id, week_start, allocation_hours)
                 VALUES ($1, $2, $3, $4::date, $5)
                 RETURNING id`,
                [tenantId, emp.id, proj.id, weekStart, hours],
              )
              insertedIds.push(Number(ins.rows[0].id))
              insertedCount++
            }
          } else {
            const dryKey = `${emp.id}::${weekStart}`
            dryRunBooked.set(dryKey, (dryRunBooked.get(dryKey) ?? 0) + (hours - prevProjectHours))
            if (isUpdate) updatedCount++
            else insertedCount++
          }
        }
      }

      const failedCount = errors.length
      const status: IngestionResult['status'] =
        mode === 'dry_run'
          ? 'preview'
          : failedCount === 0
            ? 'completed'
            : insertedCount + updatedCount > 0
              ? 'partial'
              : 'failed'

      let runId: number | null = null
      if (mode === 'commit') {
        const runRes = await client.query(
          `INSERT INTO import_runs
            (tenant_id, source_type, dataset, mode, file_name, status, total_rows, inserted_count, updated_count, failed_count, errors_json, summary_json, created_by)
           VALUES ($1, 'csv', $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12)
           RETURNING id`,
          [
            tenantId,
            dataset,
            mode,
            fileName ?? null,
            status,
            rows.length,
            insertedCount,
            updatedCount,
            failedCount,
            JSON.stringify(errors.slice(0, 100)),
            JSON.stringify({ insertedCount, updatedCount, failedCount, insertedIds }),
            actorId,
          ],
        )
        runId = Number(runRes.rows[0].id)
        if (errors.length > 0) await persistImportRowErrors(client, tenantId, runId, errors)

        await writeAuditEvent(client, {
          tenantId,
          actorId,
          action: 'import.csv.committed',
          entityType: 'import_run',
          entityId: runId,
          metadata: { dataset, fileName: fileName ?? null, insertedCount, updatedCount, failedCount, insertedIds },
        })
      }

      await client.query('COMMIT')

      return {
        runId,
        sourceType: 'csv',
        dataset,
        mode,
        status,
        totalRows: rows.length,
        insertedCount,
        updatedCount,
        failedCount,
        errors,
        previewRows,
      }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  })
}

export async function runJiraSync(params: {
  tenantId: number
  actorId: number
  demoMode?: boolean
}): Promise<IngestionResult> {
  const { tenantId, actorId, demoMode = false } = params

  return await runWithTenantDbContext(tenantId, async () => {
    const currentMonday = mondayOfDate(new Date().toISOString().slice(0, 10))
    let jiraProjects: Array<{ key: string; name: string; status: string }> = []
    let jiraIssues: Array<{ key: string; projectName: string; assigneeName: string; assigneeRole: string; hours: number }> = []

    if (demoMode) {
      jiraProjects = [
        { key: 'FIN', name: 'FinOps Billing Revamp', status: 'active' },
        { key: 'MOB', name: 'Mobile Checkout v2', status: 'planning' },
      ]
      jiraIssues = [
        { key: 'FIN-101', projectName: 'FinOps Billing Revamp', assigneeName: 'Ayesha Malik', assigneeRole: 'Frontend Developer', hours: 8 },
        { key: 'FIN-102', projectName: 'FinOps Billing Revamp', assigneeName: 'Hassan Riaz', assigneeRole: 'Backend Developer', hours: 12 },
        { key: 'MOB-201', projectName: 'Mobile Checkout v2', assigneeName: 'Hamza Iqbal', assigneeRole: 'QA Engineer', hours: 8 },
      ]
    } else {
      const connRes = await pool.query(
        `SELECT base_url, user_email, api_token, project_keys, default_weekly_hours
         FROM jira_connections WHERE tenant_id = $1`,
        [tenantId],
      )
      if (!connRes.rows.length) {
        throw new Error('No Jira connection configured. Save credentials first or use Demo Jira Sync.')
      }
      const conn = connRes.rows[0]
      const parsedUrl = new URL(String(conn.base_url))
      if (parsedUrl.protocol !== 'https:' || !parsedUrl.hostname.toLowerCase().endsWith('.atlassian.net')) {
        throw new Error('Stored Jira Base URL violates HTTPS Atlassian Cloud policy.')
      }
      const baseUrl = `${parsedUrl.protocol}//${parsedUrl.hostname.toLowerCase()}`
      const authHeader = 'Basic ' + Buffer.from(`${conn.user_email}:${decryptSecret(String(conn.api_token))}`).toString('base64')
      const keysFilter = String(conn.project_keys || '')
        .split(',')
        .map((k) => k.trim().toUpperCase())
        .filter(Boolean)

      if (
        keysFilter.length > 20 ||
        keysFilter.some((key) => !/^[A-Z][A-Z0-9_]{0,9}$/.test(key)) ||
        new Set(keysFilter).size !== keysFilter.length
      ) {
        throw new Error('Stored Jira project keys are invalid. Update the Jira connection settings.')
      }

      let startAt = 0
      for (let page = 0; page < 20; page++) {
        const projResp: Response = await fetch(`${baseUrl}/rest/api/3/project/search?startAt=${startAt}&maxResults=50`, {
          headers: { Authorization: authHeader, Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        })
        if (!projResp.ok) {
          throw new Error(`Jira API project fetch failed (HTTP ${projResp.status}). Verify URL, email, and API token.`)
        }
        const projJson = (await projResp.json()) as { values?: Array<Record<string, unknown>>; isLast?: boolean }
        const values = Array.isArray(projJson.values) ? projJson.values : []
        for (const p of values) {
          const key = String(p.key ?? '').toUpperCase()
          if (!keysFilter.length || keysFilter.includes(key)) {
            jiraProjects.push({
              key: String(p.key ?? ''),
              name: String(p.name ?? p.key ?? 'Jira Project'),
              status: 'active',
            })
          }
        }
        if (projJson.isLast || values.length < 50) break
        startAt += values.length
      }

      const jql = keysFilter.length
        ? `project in (${keysFilter.join(',')}) AND statusCategory != Done ORDER BY updated DESC`
        : `statusCategory != Done ORDER BY updated DESC`

      let nextPageToken: string | undefined = undefined
      for (let page = 0; page < 10; page++) {
        const issueResp: Response = await fetch(`${baseUrl}/rest/api/3/search/jql`, {
          method: 'POST',
          headers: { Authorization: authHeader, Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jql,
            maxResults: 100,
            ...(nextPageToken ? { nextPageToken } : {}),
            fields: ['summary', 'project', 'assignee', 'timeoriginalestimate'],
          }),
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        })
        if (!issueResp.ok) {
          throw new Error(`Jira API issue search failed (HTTP ${issueResp.status}) on page ${page + 1}.`)
        }
        const issueJson = (await issueResp.json()) as { issues?: Array<Record<string, unknown>>; nextPageToken?: string }
        const issues = Array.isArray(issueJson.issues) ? issueJson.issues : []
        for (const item of issues) {
          const fields = (item.fields ?? {}) as Record<string, unknown>
          const projObj = (fields.project ?? {}) as Record<string, unknown>
          const assigneeObj = (fields.assignee ?? null) as Record<string, unknown> | null
          if (!assigneeObj?.displayName) continue
          const seconds = Number(fields.timeoriginalestimate ?? 0)
          const fallbackDefault = Number.isFinite(Number(conn.default_weekly_hours))
            ? Math.min(40, Math.max(1, Number(conn.default_weekly_hours)))
            : 8
          const estHours = seconds > 0 ? Math.min(40, Math.max(1, Math.round((seconds / 3600) * 10) / 10)) : fallbackDefault
          jiraIssues.push({
            key: String(item.key ?? ''),
            projectName: String(projObj.name ?? 'Jira Project'),
            assigneeName: String(assigneeObj.displayName),
            assigneeRole: 'Software Engineer',
            hours: estHours,
          })
        }
        nextPageToken = typeof issueJson.nextPageToken === 'string' && issueJson.nextPageToken ? issueJson.nextPageToken : undefined
        if (!nextPageToken || issues.length === 0) break
      }
    }

    // Aggregate multiple issues per assignee+project so hours are summed, not overwritten.
    {
      const merged = new Map<string, (typeof jiraIssues)[number]>()
      for (const issue of jiraIssues) {
        const k = `${issue.assigneeName.trim().toLowerCase()}::${issue.projectName.trim().toLowerCase()}`
        const prev = merged.get(k)
        if (prev) {
          prev.hours = Math.min(40, Math.round((prev.hours + issue.hours) * 10) / 10)
          prev.key = `${prev.key},${issue.key}`
        } else {
          merged.set(k, { ...issue })
        }
      }
      jiraIssues = Array.from(merged.values())
    }

    const client = await pool.connect()
    try {
      await client.query('BEGIN')
      let insertedCount = 0
      let updatedCount = 0
      const insertedProjectIds: number[] = []
      const insertedEmployeeIds: number[] = []
      const insertedAllocationIds: number[] = []
      const errors: RowError[] = []
      const previewRows: Array<Record<string, unknown>> = []

      const projectIdMap = new Map<string, number>()
      for (const jp of jiraProjects) {
        const existing = await client.query(
          `SELECT id FROM projects WHERE tenant_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) LIMIT 1`,
          [tenantId, jp.name],
        )
        if (existing.rows.length) {
          const pid = Number(existing.rows[0].id)
          projectIdMap.set(jp.name.toLowerCase(), pid)
          updatedCount++
          previewRows.push({ type: 'project', action: 'update', key: jp.key, name: jp.name, status: jp.status })
        } else {
          const ins = await client.query(
            `INSERT INTO projects (tenant_id, name, status, start_date)
             VALUES ($1, $2, $3, $4::date) RETURNING id`,
            [tenantId, jp.name, jp.status, currentMonday],
          )
          const pid = Number(ins.rows[0].id)
          projectIdMap.set(jp.name.toLowerCase(), pid)
          insertedProjectIds.push(pid)
          insertedCount++
          previewRows.push({ type: 'project', action: 'insert', key: jp.key, name: jp.name, status: jp.status })
        }
      }

      const grouped = new Map<string, { assigneeName: string; assigneeRole: string; projectName: string; hours: number }>()
      for (const issue of jiraIssues) {
        const gKey = `${issue.assigneeName.toLowerCase()}::${issue.projectName.toLowerCase()}`
        const prev = grouped.get(gKey)
        if (prev) {
          prev.hours = Math.min(40, prev.hours + issue.hours)
        } else {
          grouped.set(gKey, {
            assigneeName: issue.assigneeName,
            assigneeRole: issue.assigneeRole,
            projectName: issue.projectName,
            hours: Math.min(40, issue.hours),
          })
        }
      }

      let rowIdx = 1
      for (const item of grouped.values()) {
        rowIdx++
        let pid = projectIdMap.get(item.projectName.toLowerCase())
        if (!pid) {
          const pRes = await client.query(
            `SELECT id FROM projects WHERE tenant_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) LIMIT 1`,
            [tenantId, item.projectName],
          )
          if (pRes.rows.length) pid = Number(pRes.rows[0].id)
        }
        if (!pid) {
          errors.push({
            row: rowIdx,
            identifier: `${item.assigneeName} -> ${item.projectName}`,
            message: `Skipped Jira issue: project "${item.projectName}" not found in workspace.`,
          })
          continue
        }

        let empId: number
        let employeeWasInserted = false
        const eRes = await client.query(
          `SELECT id FROM employees WHERE tenant_id = $1 AND LOWER(TRIM(name)) = LOWER(TRIM($2)) LIMIT 1`,
          [tenantId, item.assigneeName],
        )
        if (eRes.rows.length) {
          empId = Number(eRes.rows[0].id)
        } else {
          const newEmp = await client.query(
            `INSERT INTO employees (tenant_id, name, role, department, weekly_capacity)
             VALUES ($1, $2, $3, 'Engineering', 40) RETURNING id`,
            [tenantId, item.assigneeName, item.assigneeRole],
          )
          empId = Number(newEmp.rows[0].id)
          employeeWasInserted = true
          insertedEmployeeIds.push(empId)
          insertedCount++
        }

        await lockEmployeesByIds(client, tenantId, [empId])

        const aRes = await client.query(
          `SELECT id, allocation_hours FROM allocations
           WHERE tenant_id = $1 AND employee_id = $2 AND project_id = $3 AND week_start = $4::date
           LIMIT 1`,
          [tenantId, empId, pid, currentMonday],
        )
        const isUpdate = aRes.rows.length > 0
        const prevHours = isUpdate ? Number(aRes.rows[0].allocation_hours ?? 0) : 0

        // Never overwrite an existing (possibly manual) allocation from Jira; rollback cannot restore it.
        if (isUpdate) {
          errors.push({
            row: rowIdx,
            identifier: `${item.assigneeName} -> ${item.projectName}`,
            message: `Skipped: allocation already exists for week ${currentMonday} (${prevHours}h). Edit it manually to avoid overwriting.`,
          })
          continue
        }

        const [snap] = await getCapacitySnapshots(client, tenantId, [currentMonday], [empId])
        if (snap) {
          const otherBooked = Math.max(0, snap.booked_hours - prevHours)
          const maxAllowed = Math.max(0, snap.effective_capacity - otherBooked)
          if (item.hours > maxAllowed + 0.001) {
            errors.push({
              row: rowIdx,
              identifier: `${item.assigneeName} -> ${item.projectName}`,
              message: `Skipped Jira allocation (${item.hours}h exceeds ${maxAllowed}h remaining weekly capacity).`,
            })

            if (employeeWasInserted) {
              await client.query(
                `DELETE FROM employees e
                 WHERE e.tenant_id = $1
                   AND e.id = $2
                   AND NOT EXISTS (
                     SELECT 1 FROM allocations a
                     WHERE a.tenant_id = e.tenant_id
                       AND a.employee_id = e.id
                   )`,
                [tenantId, empId],
              )
              const insertedIndex = insertedEmployeeIds.indexOf(empId)
              if (insertedIndex !== -1) {
                insertedEmployeeIds.splice(insertedIndex, 1)
                insertedCount--
              }
            }

            continue
          }
        }

        if (isUpdate) {
          await client.query(
            `UPDATE allocations SET allocation_hours = $1 WHERE id = $2 AND tenant_id = $3`,
            [item.hours, Number(aRes.rows[0].id), tenantId],
          )
          updatedCount++
          previewRows.push({ type: 'allocation', action: 'update', employee: item.assigneeName, project: item.projectName, week_start: currentMonday, hours: item.hours })
        } else {
          const insAlloc = await client.query(
            `INSERT INTO allocations (tenant_id, employee_id, project_id, week_start, allocation_hours)
             VALUES ($1, $2, $3, $4::date, $5)
             RETURNING id`,
            [tenantId, empId, pid, currentMonday, item.hours],
          )
          insertedAllocationIds.push(Number(insAlloc.rows[0].id))
          insertedCount++
          previewRows.push({ type: 'allocation', action: 'insert', employee: item.assigneeName, project: item.projectName, week_start: currentMonday, hours: item.hours })
        }
      }

      if (!demoMode) {
        await client.query(
          `UPDATE jira_connections SET last_synced_at = NOW(), updated_at = NOW() WHERE tenant_id = $1`,
          [tenantId],
        )
      }

      const failedCount = errors.length
      const totalRows = jiraProjects.length + grouped.size
      const runRes = await client.query(
        `INSERT INTO import_runs
          (tenant_id, source_type, dataset, mode, file_name, status, total_rows, inserted_count, updated_count, failed_count, errors_json, summary_json, created_by)
         VALUES ($1, 'jira', 'jira_bundle', 'commit', $2, $3, $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10)
         RETURNING id`,
        [
          tenantId,
          demoMode ? 'Jira Demo Payload' : 'Jira Cloud REST API',
          failedCount === 0 ? 'completed' : 'partial',
          totalRows,
          insertedCount,
          updatedCount,
          failedCount,
          JSON.stringify(errors.slice(0, 100)),
          JSON.stringify({
            demoMode,
            projectsSynced: jiraProjects.length,
            allocationsSynced: grouped.size,
            failedCount,
            insertedProjectIds,
            insertedEmployeeIds,
            insertedAllocationIds,
          }),
          actorId,
        ],
      )
      const runId = Number(runRes.rows[0].id)
      if (errors.length > 0) await persistImportRowErrors(client, tenantId, runId, errors)

      await writeAuditEvent(client, {
        tenantId,
        actorId,
        action: demoMode ? 'import.jira.demo_synced' : 'import.jira.synced',
        entityType: 'import_run',
        entityId: runId,
        metadata: { demoMode, insertedCount, updatedCount, failedCount },
      })

      await client.query('COMMIT')

      return {
        runId,
        sourceType: 'jira',
        dataset: 'jira_bundle',
        mode: 'commit',
        status: failedCount === 0 ? 'completed' : 'partial',
        totalRows,
        insertedCount,
        updatedCount,
        failedCount,
        errors,
        previewRows,
      }
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  })
}