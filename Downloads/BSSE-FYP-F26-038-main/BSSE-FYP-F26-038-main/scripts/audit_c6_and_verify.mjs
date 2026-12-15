import fs from 'node:fs'

// 1. Update health-model.ts so omitted riskScoreScale defaults strictly to '0-100'
{
  const p = 'src/lib/health-model.ts'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace(
    /const normalizedRisk =[\s\S]*?;/,
    "const normalizedRisk = input.riskScoreScale === '0-1' ? rawRisk * 100 : rawRisk;",
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 2. Update regex in tests/c5-health-and-persistence.test.mjs to match 'projects.manage'
{
  const p = 'tests/c5-health-and-persistence.test.mjs'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace("persist \\? 'projects\\.edit' : 'projects\\.view'", "persist \\? 'projects\\.manage' : 'projects\\.view'")
  fs.writeFileSync(p, code, 'utf8')
}

for (const f of ['src/app/api/imports/csv/route.ts', 'src/app/api/imports/jira/route.ts', 'src/app/api/imports/route.ts']) {
  console.log('=== ' + f + ' ===')
  console.log(fs.readFileSync(f, 'utf8'))
}
