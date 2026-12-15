import fs from 'node:fs'

const checks = []
function verify(label, ok) {
  checks.push(`${ok ? '[OK]' : '[MISS]'} ${label}`)
}

// 1. Critical #1: Add runWithPublicDbContext to src/lib/db.ts & wrap unauthenticated auth/health routes
{
  const p = 'src/lib/db.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  if (!code.includes('runWithPublicDbContext')) {
    code = code.replace(
      /export async function runWithTenantCreate/,
      `export async function runWithPublicDbContext<T>(fn: () => Promise<T>): Promise<T> {
  return tenantStorage.run({ tenantId: 0, bypassTenant: false }, fn)
}

export async function runWithTenantCreate`,
    )
    fs.writeFileSync(p, code, 'utf8')
  }
  verify('db.ts runWithPublicDbContext', fs.readFileSync(p, 'utf8').includes('runWithPublicDbContext'))

  const publicRoutes = [
    'src/app/api/auth/login/route.ts',
    'src/app/api/auth/signup/route.ts',
    'src/app/api/auth/forgot-password/route.ts',
    'src/app/api/auth/reset-password/route.ts',
    'src/app/api/auth/accept-invite/route.ts',
    'src/app/api/health/route.ts',
  ]
  for (const rp of publicRoutes) {
    if (!fs.existsSync(rp)) continue
    let rcode = fs.readFileSync(rp, 'utf8').replace(/\r\n/g, '\n')
    if (!rcode.includes('runWithPublicDbContext')) {
      if (rcode.includes("from '@/lib/db'")) {
        rcode = rcode.replace(/import\s*\{([^}]+)\}\s*from\s*'@\/lib\/db'/, (_, imports) => {
          return `import { ${imports.trim()}, runWithPublicDbContext } from '@/lib/db'`
        })
      } else {
        rcode = `import { runWithPublicDbContext } from '@/lib/db'\n` + rcode
      }
      rcode = rcode.replace(
        /export async function (GET|POST|PUT|PATCH|DELETE)\(([^)]*)\)\s*\{/g,
        `export async function $1($2) {\n  return runWithPublicDbContext(async () => {`,
      )
      rcode = rcode.replace(/\n\}\s*$/g, '\n  })\n}\n')
      fs.writeFileSync(rp, rcode, 'utf8')
    }
    verify(`${rp} public DB context`, fs.readFileSync(rp, 'utf8').includes('runWithPublicDbContext'))
  }
}

// 2. C2-2: Prototype-safe isWorkspaceRole in src/lib/roles.ts
{
  const p = 'src/lib/roles.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  code = code.replace(
    /export function isWorkspaceRole\([\s\S]*?\n\}/,
    `export function isWorkspaceRole(role: string): role is WorkspaceRole {\n  return Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, role) || (WORKSPACE_ROLES as readonly string[]).includes(role)\n}`,
  )
  fs.writeFileSync(p, code, 'utf8')
  verify('roles.ts prototype guard', fs.readFileSync(p, 'utf8').includes('hasOwnProperty'))
}

// 3. P2 Health Model fixes in src/lib/health-model.ts
{
  const p = 'src/lib/health-model.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  code = code.replace(
    /compositeScore:\s*0,\s*capacityScore:\s*0,\s*costScore:\s*0,\s*riskScore:\s*0,/g,
    'compositeScore: null,\n    capacityScore: null,\n    costScore: null,\n    riskScore: null,',
  )
  code = code.replace(
    `    input.avgUtilizationPct < 0 ||
    input.avgUtilizationPct > 300
  ) {
    return unknownResult(input, 'Out-of-range telemetry detected (negative or >300% utilization fail-closed guard)')`,
    `    input.avgUtilizationPct < 0
  ) {
    return unknownResult(input, 'Out-of-range telemetry detected (negative telemetry fail-closed guard)')`,
  )
  code = code.replace(
    `  const overloadRatio =
    input.totalMemberCount > 0 ? input.overloadedMemberCount / input.totalMemberCount : 0
  let capacityScore = 100`,
    `  const overloadRatio =
    input.totalMemberCount > 0 ? input.overloadedMemberCount / input.totalMemberCount : 0
  let capacityScore = input.totalMemberCount === 0 ? 50 : 100
  if (input.totalMemberCount === 0) {
    reasons.push('No team members staffed on project yet (neutral capacity baseline)')
  }`,
  )
  code = code.replace(
    `    if (costVariancePct > 0) {
      costScore -= costVariancePct * 2.5
      reasons.push(\`Projected spend is \${costVariancePct.toFixed(1)}% over budget\`)
    } else if (costVariancePct > -5) {
      costScore -= 10
    }`,
    `    if (costVariancePct > 0) {
      costScore -= Math.max(1, costVariancePct * 2.5)
      reasons.push(\`Projected spend is \${costVariancePct.toFixed(1)}% over budget\`)
    }`,
  )
  fs.writeFileSync(p, code, 'utf8')
  const updated = fs.readFileSync(p, 'utf8')
  verify('health-model.ts null unknown scores & zero-member baseline', updated.includes('compositeScore: null') && updated.includes('totalMemberCount === 0 ? 50 : 100'))
}

// 4. Critical #2 & High #12, #13: Fix src/lib/ingestion.ts
{
  const p = 'src/lib/ingestion.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

  code = code.replace(
    /function normalizeDate\(value: unknown\): string \| null \{[\s\S]*?\n\}/,
    `function isValidYmd(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false
  if (m < 1 || m > 12 || d < 1 || d > 31) return false
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

function normalizeDate(value: unknown): string | null {
  const raw = String(value ?? '').trim()
  if (!raw) return null
  const iso = raw.match(/^(\\d{4})-(\\d{2})-(\\d{2})$/)
  if (iso) {
    const y = Number(iso[1]), m = Number(iso[2]), d = Number(iso[3])
    return isValidYmd(y, m, d) ? raw : null
  }
  const slash = raw.match(/^(\\d{1,2})\\/(\\d{1,2})\\/(\\d{4})$/)
  if (slash) {
    const m = Number(slash[1]), d = Number(slash[2]), y = Number(slash[3])
    if (!isValidYmd(y, m, d)) return null
    return \`\${String(y).padStart(4, '0')}-\${String(m).padStart(2, '0')}-\${String(d).padStart(2, '0')}\`
  }
  return null
}`,
  )

  code = code.replace(
    /async function persistImportRowErrors\([\s\S]*?\n\}/,
    `async function persistImportRowErrors(
  client: { query: (sql: string, params?: unknown[]) => Promise<unknown> },
  tenantId: number,
  runId: number,
  errors: RowError[],
) {
  for (const err of errors.slice(0, 100)) {
    await client.query('SAVEPOINT sp_row_err')
    try {
      await client.query(
        \`INSERT INTO import_row_error (tenant_id, import_run_id, row_number, raw_data, error_message)
         VALUES ($1, $2, $3, $4::jsonb, $5)\`,
        [tenantId, runId, err.row, JSON.stringify({ identifier: err.identifier }), err.message],
      )
      await client.query('RELEASE SAVEPOINT sp_row_err')
    } catch {
      await client.query('ROLLBACK TO SAVEPOINT sp_row_err').catch(() => undefined)
    }
  }
}`,
  )

  code = code.replace(
    `const statusRaw = cleanText(raw.status || 'planning').toLowerCase()`,
    `const statusProvided = cleanText(raw.status)
          const statusRaw = (statusProvided || 'planning').toLowerCase()`,
  )
  code = code.replace(
    `                     status = $4
                 WHERE id = $5 AND tenant_id = $6`,
    `                     status = CASE WHEN $7::boolean THEN $4 ELSE status END
                 WHERE id = $5 AND tenant_id = $6`,
  )
  code = code.replace(
    `[startDate, endDate, budget, statusRaw, existing.id, tenantId]`,
    `[startDate, endDate, budget, statusRaw, existing.id, tenantId, Boolean(statusProvided)]`,
  )

  code = code.replace(
    `          const role = cleanText(raw.role) || 'Team Member'
          const department = cleanText(raw.department) || 'Engineering'
          const capRaw = cleanText(raw.weekly_capacity)
          const weeklyCapacity = capRaw ? Number(capRaw) : 40`,
    `          const roleProvided = cleanText(raw.role)
          const deptProvided = cleanText(raw.department)
          const role = roleProvided || 'Team Member'
          const department = deptProvided || 'Engineering'
          const capRaw = cleanText(raw.weekly_capacity)
          const weeklyCapacity = capRaw ? Number(capRaw) : 40`,
  )
  code = code.replace(
    `                \`UPDATE employees
                 SET role = $1, department = $2, weekly_capacity = $3
                 WHERE id = $4 AND tenant_id = $5\`,
                [role, department, weeklyCapacity, existing.id, tenantId],`,
    `                \`UPDATE employees
                 SET role = CASE WHEN $6::boolean THEN $1 ELSE role END,
                     department = CASE WHEN $7::boolean THEN $2 ELSE department END,
                     weekly_capacity = CASE WHEN $8::boolean THEN $3 ELSE weekly_capacity END
                 WHERE id = $4 AND tenant_id = $5\`,
                [role, department, weeklyCapacity, existing.id, tenantId, Boolean(roleProvided), Boolean(deptProvided), Boolean(capRaw)],`,
  )

  code = code.replace(
    `    const previewRows: Array<Record<string, unknown>> = []`,
    `    const previewRows: Array<Record<string, unknown>> = []
    const dryRunBooked = new Map<string, number>()`,
  )
  code = code.replace(
    `              const otherBooked = Math.max(0, snap.booked_hours - prevProjectHours)
              const maxAllowed = Math.max(0, snap.effective_capacity - otherBooked)`,
    `              const dryKey = \`\${emp.id}::\${weekStart}\`
              const batchExtra = mode === 'dry_run' ? (dryRunBooked.get(dryKey) ?? 0) : 0
              const otherBooked = Math.max(0, snap.booked_hours - prevProjectHours) + batchExtra
              const maxAllowed = Math.max(0, snap.effective_capacity - otherBooked)`,
  )
  code = code.replace(
    `          } else {
            if (isUpdate) updatedCount++
            else insertedCount++
          }`,
    `          } else {
            const dryKey = \`\${emp.id}::\${weekStart}\`
            dryRunBooked.set(dryKey, (dryRunBooked.get(dryKey) ?? 0) + (hours - prevProjectHours))
            if (isUpdate) updatedCount++
            else insertedCount++
          }`,
  )

  code = code.replace(
    `      const projResp = await fetch(\`\${baseUrl}/rest/api/3/project/search?maxResults=50\`, {
        headers: { Authorization: authHeader, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      if (!projResp.ok) {
        throw new Error(\`Jira API project fetch failed (HTTP \${projResp.status}). Verify URL, email, and API token.\`)
      }
      const projJson = await projResp.json()
      const values = Array.isArray(projJson.values) ? projJson.values : []
      jiraProjects = values
        .filter((p: Record<string, unknown>) => !keysFilter.length || keysFilter.includes(String(p.key ?? '').toUpperCase()))
        .map((p: Record<string, unknown>) => ({
          key: String(p.key ?? ''),
          name: String(p.name ?? p.key ?? 'Jira Project'),
          status: 'active',
        }))`,
    `      let startAt = 0
      for (let page = 0; page < 20; page++) {
        const projResp: Response = await fetch(\`\${baseUrl}/rest/api/3/project/search?startAt=\${startAt}&maxResults=50\`, {
          headers: { Authorization: authHeader, Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        })
        if (!projResp.ok) {
          throw new Error(\`Jira API project fetch failed (HTTP \${projResp.status}). Verify URL, email, and API token.\`)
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
      }`,
  )

  code = code.replace(
    `        if (!issueResp.ok) break`,
    `        if (!issueResp.ok) {
          throw new Error(\`Jira API issue search failed (HTTP \${issueResp.status}) on page \${page + 1}.\`)
        }`,
  )

  code = code.replace(
    `          const seconds = Number(fields.timeoriginalestimate ?? 0)
          const estHours = seconds > 0 ? Math.min(40, Math.max(2, Math.round((seconds / 3600) * 10) / 10)) : Number(conn.default_weekly_hours || 8)`,
    `          const seconds = Number(fields.timeoriginalestimate ?? 0)
          const fallbackDefault = Number.isFinite(Number(conn.default_weekly_hours))
            ? Math.min(40, Math.max(1, Number(conn.default_weekly_hours)))
            : 8
          const estHours = seconds > 0 ? Math.min(40, Math.max(1, Math.round((seconds / 3600) * 10) / 10)) : fallbackDefault`,
  )

  code = code.replace(
    `        if (existing.rows.length) {
          const pid = Number(existing.rows[0].id)
          await client.query(\`UPDATE projects SET status = $1 WHERE id = $2 AND tenant_id = $3\`, [jp.status, pid, tenantId])`,
    `        if (existing.rows.length) {
          const pid = Number(existing.rows[0].id)`,
  )

  code = code.replace(
    `        if (!pid) continue`,
    `        if (!pid) {
          errors.push({
            row: rowIdx,
            identifier: \`\${item.assigneeName} -> \${item.projectName}\`,
            message: \`Skipped Jira issue: project "\${item.projectName}" not found in workspace.\`,
          })
          continue
        }`,
  )

  fs.writeFileSync(p, code, 'utf8')
  const updated = fs.readFileSync(p, 'utf8')
  verify('ingestion.ts raw_data + SAVEPOINT + dryRunBooked + pagination', updated.includes('SAVEPOINT sp_row_err') && updated.includes('raw_data') && updated.includes('dryRunBooked'))
}

// 5. High #14: Mark skipped rollback runs as rollback_partial in src/app/api/imports/route.ts
{
  const p = 'src/app/api/imports/route.ts'
  if (fs.existsSync(p)) {
    let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
    code = code.replace(
      `SET status = 'rolled_back'`,
      `SET status = CASE WHEN $3::int > 0 THEN 'rollback_partial' ELSE 'rolled_back' END`,
    )
    code = code.replace(
      `[runId, user.tenantId]`,
      `[runId, user.tenantId, typeof skippedCount === 'number' ? skippedCount : 0]`,
    )
    fs.writeFileSync(p, code, 'utf8')
    verify('imports/route.ts rollback_partial status', fs.readFileSync(p, 'utf8').includes('rollback_partial'))
  }
}

// 6. Critical #3: Fix feasibility endpoint path
{
  const p = 'src/app/api/projects/feasibility/route.ts'
  if (fs.existsSync(p)) {
    let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
    code = code.replace(/\/predict\/feasibility/g, '/feasibility/analyze')
    fs.writeFileSync(p, code, 'utf8')
    verify('feasibility/route.ts /feasibility/analyze endpoint', fs.readFileSync(p, 'utf8').includes('/feasibility/analyze'))
  }
}

// 7. High #6 & #10: Fix predict-risk/route.ts
{
  const p = 'src/app/api/projects/[id]/predict-risk/route.ts'
  if (fs.existsSync(p)) {
    let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
    code = code.replace(
      /Boolean\(r\.delayed_outcome\)/g,
      'r.delayed_outcome === null || r.delayed_outcome === undefined ? null : Boolean(r.delayed_outcome)',
    )
    code = code.replace(
      /user\.role === 'Admin'/g,
      `(user.role === 'Admin' || user.role === 'Portfolio Manager')`,
    )
    code = code.replace(/daysRemaining\s*=\s*45/g, 'daysRemaining = null')
    fs.writeFileSync(p, code, 'utf8')
    const updated = fs.readFileSync(p, 'utf8')
    verify('predict-risk/route.ts null label & Portfolio Manager access', updated.includes('r.delayed_outcome === null') && updated.includes('Portfolio Manager'))
  }
}

// 8. Critical #4 & #5: Baseline sequences & non-destructive duplicate allocation merge
{
  const p0 = 'database/migrations/000_baseline.sql'
  let sql0 = fs.readFileSync(p0, 'utf8')
  const seqMatches = [...sql0.matchAll(/nextval\('([a-z0-9_]+)'::regclass\)/gi)].map((m) => m[1])
  const uniqueSeqs = [...new Set(seqMatches)]
  if (uniqueSeqs.length > 0 && !sql0.includes('-- AUTO-GENERATED SEQUENCES FOR CLEAN BOOTSTRAP')) {
    sql0 =
      '-- AUTO-GENERATED SEQUENCES FOR CLEAN BOOTSTRAP\n' +
      uniqueSeqs.map((s) => `CREATE SEQUENCE IF NOT EXISTS public.${s};`).join('\n') +
      '\n\n' +
      sql0
    fs.writeFileSync(p0, sql0, 'utf8')
  }
  verify('000_baseline.sql sequences bootstrapped', fs.readFileSync(p0, 'utf8').includes('CREATE SEQUENCE IF NOT EXISTS'))

  const p3 = 'database/migrations/202612030001_complete_audit_schema.sql'
  let sql3 = fs.readFileSync(p3, 'utf8').replace(/\r\n/g, '\n')
  sql3 = sql3.replace(
    /DELETE FROM allocations a[\s\S]*?AND a\.id < b\.id;/,
    `WITH agg AS (
  SELECT employee_id, project_id, week_start, MAX(id) AS keep_id, SUM(allocated_hours) AS total_hours
  FROM allocations
  GROUP BY employee_id, project_id, week_start
  HAVING COUNT(*) > 1
)
UPDATE allocations a
SET allocated_hours = agg.total_hours
FROM agg
WHERE a.id = agg.keep_id;

DELETE FROM allocations a
USING allocations b
WHERE a.employee_id = b.employee_id
  AND a.project_id = b.project_id
  AND a.week_start = b.week_start
  AND a.id < b.id;`,
  )
  fs.writeFileSync(p3, sql3, 'utf8')
  verify('202612030001 non-destructive allocation merge', fs.readFileSync(p3, 'utf8').includes('SUM(allocated_hours)'))
}

// 9. Schema hardening migration 202612040005
{
  const mig = `-- 202612040005_audit_remediation_schema.sql
ALTER TABLE IF EXISTS import_row_error DROP CONSTRAINT IF EXISTS import_row_error_import_run_id_fkey;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'import_row_error')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'import_runs') THEN
    ALTER TABLE import_row_error
      ADD CONSTRAINT import_row_error_import_run_id_fkey
      FOREIGN KEY (import_run_id) REFERENCES import_runs(id) ON DELETE CASCADE NOT VALID;
  END IF;
END $$;

ALTER TABLE IF EXISTS skills ADD COLUMN IF NOT EXISTS tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE;
UPDATE skills s
SET tenant_id = sub.tenant_id
FROM (
  SELECT DISTINCT es.skill_id, e.tenant_id
  FROM employee_skills es
  JOIN employees e ON e.id = es.employee_id
) sub
WHERE s.id = sub.skill_id AND s.tenant_id IS NULL;

ALTER TABLE IF EXISTS skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS skills FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_skills ON skills;
CREATE POLICY tenant_isolation_skills ON skills
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique_idx ON users (LOWER(email));

ALTER TABLE IF EXISTS portfolio_health_snapshots
  ALTER COLUMN composite_score DROP NOT NULL,
  ALTER COLUMN capacity_score DROP NOT NULL,
  ALTER COLUMN cost_score DROP NOT NULL,
  ALTER COLUMN risk_score DROP NOT NULL;

ALTER TABLE IF EXISTS model_version
  ALTER COLUMN mae_cost TYPE NUMERIC(12,4);
`
  fs.writeFileSync('database/migrations/202612040005_audit_remediation_schema.sql', mig, 'utf8')
  verify('202612040005 migration created', fs.existsSync('database/migrations/202612040005_audit_remediation_schema.sql'))
}

console.log(checks.join('\n'))
