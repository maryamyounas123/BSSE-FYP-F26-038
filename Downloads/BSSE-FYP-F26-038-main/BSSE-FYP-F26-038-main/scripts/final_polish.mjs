import fs from 'node:fs'

// 1. Fix src/lib/db.ts:155 (TenantDbContext only takes { tenantId: 0 })
{
  const p = 'src/lib/db.ts'
  let code = fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n')
  code = code.replace(
    /return tenantDbContext\.run\(\{ tenantId: 0, bypassTenant: false \}, fn\)/,
    'return tenantDbContext.run({ tenantId: 0 }, fn)',
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 2. Restore line 69 in tests/c5-health-and-persistence.test.mjs back to 'unknown'
{
  const tp = 'tests/c5-health-and-persistence.test.mjs'
  const lines = fs.readFileSync(tp, 'utf8').replace(/\r\n/g, '\n').split('\n')
  if (lines[68] && lines[68].includes("'red'")) {
    lines[68] = lines[68].replace("'red'", "'unknown'")
  }
  fs.writeFileSync(tp, lines.join('\n'), 'utf8')
}
