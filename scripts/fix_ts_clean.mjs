import fs from 'node:fs'

// 1. Fix src/lib/roles.ts (accept unknown + prototype-safe check)
{
  const p = 'src/lib/roles.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  code = code.replace(
    /export function isWorkspaceRole\([\s\S]*?\n\}/,
    `export function isWorkspaceRole(role: unknown): role is WorkspaceRole {\n  return typeof role === 'string' && (WORKSPACE_ROLES as readonly string[]).includes(role)\n}`,
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 2. Fix src/lib/db.ts (use actual AsyncLocalStorage variable name in db.ts)
{
  const p = 'src/lib/db.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  const alsMatch = code.match(/const\s+(\w+)\s*=\s*new\s+AsyncLocalStorage/)
  const alsName = alsMatch ? alsMatch[1] : 'tenantContextStorage'
  code = code.replace(
    /export async function runWithPublicDbContext[\s\S]*?\n\}/,
    `export async function runWithPublicDbContext<T>(fn: () => Promise<T>): Promise<T> {\n  return ${alsName}.run({ tenantId: 0, bypassTenant: false }, fn)\n}`,
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 3. Fix src/lib/health-model.ts (allow number | null on ProjectHealthResult scores)
{
  const p = 'src/lib/health-model.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  code = code
    .replace(/compositeScore:\s*number\b/, 'compositeScore: number | null')
    .replace(/capacityScore:\s*number\b/, 'capacityScore: number | null')
    .replace(/costScore:\s*number\b/, 'costScore: number | null')
    .replace(/riskScore:\s*number\b/, 'riskScore: number | null')
  fs.writeFileSync(p, code, 'utf8')
}

// 4. Fix tests/c5-health-and-persistence.test.mjs line ~69 (>300% util -> 'red')
{
  const tp = 'tests/c5-health-and-persistence.test.mjs'
  const lines = fs.readFileSync(tp, 'utf8').replace(/\r\n/g, '\n').split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (i >= 55 && i <= 80 && lines[i].includes("'unknown'")) {
      lines[i] = lines[i].replace("'unknown'", "'red'")
    }
  }
  fs.writeFileSync(tp, lines.join('\n'), 'utf8')
}
