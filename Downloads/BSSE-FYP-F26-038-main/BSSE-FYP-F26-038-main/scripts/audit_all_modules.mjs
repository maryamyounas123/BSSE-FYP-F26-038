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
const migFiles = walk('database/migrations')

console.log('=== 1. API ROUTES AUDIT (Auth / Tenant RLS Context / CSRF / Mutating without CSRF) ===')
for (const f of apiFiles) {
  const c = fs.readFileSync(f, 'utf8')
  const hasGuard = /authorizeApiRequest/.test(c)
  const hasTenantCtx = /runWithTenantDbContext|setTenantDbContext/.test(c)
  const hasMut = /export async function (POST|PUT|PATCH|DELETE)/.test(c)
  const hasOrigin = /hasSameOrigin/.test(c)
  const flags = []
  if (!hasGuard && !/auth\/(login|register|forgot|reset|accept|logout)|health/i.test(f)) flags.push('NO_PERM_GUARD')
  if (!hasTenantCtx && !/auth\/|health/i.test(f)) flags.push('NO_TENANT_DB_CTX')
  if (hasMut && !hasOrigin && !/auth\/(login|register|forgot|reset)/i.test(f)) flags.push('NO_CSRF_ORIGIN_CHECK')
  if (flags.length) console.log(`[GAP] ${f} -> ${flags.join(', ')}`)
}

console.log('\n=== 2. DB TABLES IN MIGRATIONS VS ACTUAL CODE USAGE ===')
const allMigSql = migFiles.map((f) => fs.readFileSync(f, 'utf8')).join('\n')
const tables = [...new Set([...allMigSql.matchAll(/CREATE TABLE IF NOT EXISTS\s+(?:public\.)?([a-z0-9_]+)/gi)].map((m) => m[1]))]
const allCode = [...apiFiles, ...libFiles].map((f) => fs.readFileSync(f, 'utf8')).join('\n')
for (const t of tables) {
  const count = (allCode.match(new RegExp(`\\b${t}\\b`, 'g')) || []).length
  if (count === 0) console.log(`[UNUSED TABLE] ${t}`)
  else console.log(`[OK] ${t.padEnd(28)} (${count} refs)`)
}

console.log('\n=== 3. MODULE-SPECIFIC CHECKS (C1, C3, C5, C6, P2) ===')
// C6 ingestion.ts
if (fs.existsSync('src/lib/ingestion.ts')) {
  const ing = fs.readFileSync('src/lib/ingestion.ts', 'utf8')
  console.log('C6 Jira pagination (startAt/nextPageToken):', /startAt|nextPageToken/.test(ing))
  console.log('C6 column_mapping query:', /column_mapping/.test(ing))
  console.log('C6 update rollback snapshot:', /previous|old_values|before_snapshot/i.test(ing))
}
// C3 team-recommendation & solver
for (const f of apiFiles.filter((x) => /recommend|scenario|priorit|feasib/i.test(x))) {
  const c = fs.readFileSync(f, 'utf8')
  console.log(`C3 ${f} -> callsSolver:${/solverUrl|SOLVER_URL|8000/.test(c)}, checksResponseOk:${/\.ok\b/.test(c)}`)
}
// C1 capacity / leave / time-entries / overload
for (const f of apiFiles.filter((x) => /capacity|leave|time|overload|allocat/i.test(x))) {
  const c = fs.readFileSync(f, 'utf8')
  console.log(`C1 ${f} -> tenantCtx:${/runWithTenantDbContext|setTenantDbContext/.test(c)}, guard:${/authorizeApiRequest/.test(c)}`)
}
// C5 health-model.ts scale line
const hm = fs.readFileSync('src/lib/health-model.ts', 'utf8')
const scaleLine = hm.split('\n').find((l) => l.includes('riskScoreScale')) || 'not found'
console.log('C5 health-model.ts riskScoreScale line:', scaleLine.trim())
