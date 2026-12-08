import fs from 'node:fs'
import path from 'node:path'

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  let out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out = out.concat(walk(full))
    else out.push(full.replace(/\\/g, '/'))
  }
  return out
}

const apiFiles = walk('src/app/api')
const libFiles = walk('src/lib')
const pageFiles = walk('src/app').filter((f) => f.endsWith('.tsx'))
const migFiles = walk('database/migrations')
const pyFiles = walk('solver-service').filter((f) => f.endsWith('.py') && !f.includes('.venv'))

console.log('==================== 1. SECURITY, RBAC, TENANT RLS & CSRF ====================')
for (const f of apiFiles) {
  const c = fs.readFileSync(f, 'utf8')
  const issues = []
  const isPublicAuth = /\/api\/auth\/(login|signup|forgot-password|reset-password|accept-invite|logout)|\/api\/health/.test(f)
  if (!isPublicAuth && !/authorizeApiRequest/.test(c)) issues.push('MISSING_RBAC_GUARD')
  if (!isPublicAuth && !/withRequestTenant/.test(c)) issues.push('MISSING_withRequestTenant')
  if (!isPublicAuth && !/runWithTenantDbContext|setTenantDbContext/.test(c)) issues.push('MISSING_DB_RLS_CONTEXT')
  if (/export async function (POST|PUT|PATCH|DELETE)/.test(c) && !isPublicAuth && !/hasSameOrigin/.test(c)) {
    issues.push('MISSING_CSRF_hasSameOrigin')
  }
  // Check raw SQL queries missing tenant_id filter on tenant-scoped tables
  const queries = [...c.matchAll(/`([\s\S]*?)`/g)].map((m) => m[1]).filter((q) => /\b(SELECT|UPDATE|DELETE|INSERT INTO)\b/i.test(q))
  for (const q of queries) {
    if (/\b(projects|employees|allocations|weekly_time_entries|leave_requests|holidays|team_requirements|demand_requests|what_if_scenarios|generated_reports|import_runs|jira_connections|prediction_result|project_snapshot|project_health_snapshot|overload_rules|notifications|audit_events)\b/i.test(q)) {
      if (!/tenant_id/i.test(q)) {
        issues.push('SQL_WITHOUT_TENANT_ID: ' + q.replace(/\s+/g, ' ').slice(0, 90))
      }
    }
  }
  if (issues.length) console.log(`[${f}]\n  - ${issues.join('\n  - ')}`)
}

console.log('\n==================== 2. DATA INTEGRITY, TRANSACTIONS, PAGINATION & INPUT VALIDATION ====================')
for (const f of apiFiles) {
  const c = fs.readFileSync(f, 'utf8')
  const issues = []
  const isMutating = /export async function (POST|PUT|PATCH|DELETE)/.test(c)
  // Multiple INSERT/UPDATE/DELETE without BEGIN/COMMIT transaction
  const writeCount = (c.match(/\b(INSERT INTO|UPDATE\s+[a-z_]+|DELETE FROM)\b/gi) || []).length
  if (isMutating && writeCount >= 2 && !/\bBEGIN\b/.test(c)) {
    issues.push(`MULTI_WRITE_NO_TRANSACTION (${writeCount} writes without BEGIN/COMMIT)`)
  }
  // Unbounded SELECT without LIMIT on list endpoints
  if (/export async function GET/.test(c) && !/\[id\]/.test(f) && /\bSELECT\b/i.test(c) && !/\bLIMIT\b/i.test(c)) {
    issues.push('UNBOUNDED_GET_QUERY (no LIMIT)')
  }
  // Unvalidated Number(id) allowing floats/negatives
  if (/Number\((id|projectId|employeeId|runId|scenarioId|requestId)\)/.test(c) && !/Number\.isInteger/.test(c)) {
    issues.push('FLOAT_ID_ALLOWED (uses Number() without Number.isInteger)')
  }
  // Silent catch blocks hiding errors
  const silentCatches = (c.match(/catch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\/[^\n]*)?\s*\}/g) || []).length
  if (silentCatches > 0) issues.push(`SILENT_CATCH_BLOCKS (${silentCatches})`)
  if (issues.length) console.log(`[${f}]\n  - ${issues.join('\n  - ')}`)
}

console.log('\n==================== 3. CORE LIBS & MODULE LOGIC (C1, C3, C5, C6, P2) ====================')
for (const f of libFiles) {
  const c = fs.readFileSync(f, 'utf8')
  const issues = []
  if (/TODO|FIXME|mock|stub|placeholder|hardcoded/i.test(c)) issues.push('HAS_TODO_OR_MOCK_COMMENT')
  if (/http:\/\/localhost|127\.0\.0\.1/.test(c) && !/process\.env/.test(c)) issues.push('HARDCODED_LOCALHOST_URL')
  if (issues.length) console.log(`[${f}] -> ${issues.join(', ')}`)
}
if (fs.existsSync('src/lib/ingestion.ts')) {
  const ing = fs.readFileSync('src/lib/ingestion.ts', 'utf8')
  console.log('[src/lib/ingestion.ts] details:')
  console.log('  - Jira pagination (startAt/nextPageToken):', /startAt|nextPageToken/.test(ing))
  console.log('  - column_mapping persistence:', /column_mapping/.test(ing))
  console.log('  - import_row_error persistence:', /import_row_error/.test(ing))
  console.log('  - update rollback before-snapshot:', /before|previous|old/i.test(ing))
  console.log('  - uses transaction BEGIN/COMMIT:', /\bBEGIN\b/.test(ing))
}
if (fs.existsSync('src/lib/health-model.ts')) {
  const hm = fs.readFileSync('src/lib/health-model.ts', 'utf8')
  console.log('[src/lib/health-model.ts] lines 55-85:\n' + hm.split('\n').slice(54, 85).map((l, i) => `  ${i + 55}: ${l}`).join('\n'))
}

console.log('\n==================== 4. UI PAGES (ERROR HANDLING, EMPTY STATES, HARDCODED VALUES) ====================')
for (const f of pageFiles) {
  const c = fs.readFileSync(f, 'utf8')
  const issues = []
  if (/fetch\(/.test(c) && !/res\.ok|response\.ok/.test(c)) issues.push('FETCH_WITHOUT_RES_OK_CHECK')
  if (/TODO|FIXME|coming soon|placeholder data|sample data/i.test(c)) issues.push('UI_PLACEHOLDER_OR_TODO_TEXT')
  if (issues.length) console.log(`[${f}] -> ${issues.join(', ')}`)
}

console.log('\n==================== 5. PYTHON SOLVER SERVICE ====================')
for (const f of pyFiles) {
  const c = fs.readFileSync(f, 'utf8')
  const issues = []
  if (/except\s*:|except Exception\s*:\s*pass/.test(c)) issues.push('BARE_EXCEPT_PASS')
  if (/TODO|FIXME|mock|stub/i.test(c)) issues.push('TODO_OR_MOCK')
  if (issues.length) console.log(`[${f}] -> ${issues.join(', ')}`)
}
