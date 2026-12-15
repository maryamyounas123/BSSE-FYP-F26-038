import fs from 'node:fs'

// 1. Fix syntax in src/app/api/auth/accept-invite/route.ts & src/app/api/health/route.ts
for (const rp of ['src/app/api/auth/accept-invite/route.ts', 'src/app/api/health/route.ts']) {
  let code = fs.readFileSync(rp, 'utf8').replace(/\r\n/g, '\n')
  // Strip broken wrapper lines and re-wrap each exported handler cleanly
  code = code.replace(/\n  return runWithPublicDbContext\(async \(\) => \{/g, '')
  code = code.replace(/\n  \}\)\n\}\s*$/g, '\n}\n')
  // Wrap each exported async function block properly using brace counting
  const fnRegex = /export async function (GET|POST|PUT|PATCH|DELETE)\(([^)]*)\)\s*\{/g
  let out = ''
  let lastIdx = 0
  let m
  while ((m = fnRegex.exec(code)) !== null) {
    out += code.slice(lastIdx, m.index)
    const header = m[0]
    let depth = 1
    let i = m.index + header.length
    while (i < code.length && depth > 0) {
      if (code[i] === '{') depth++
      else if (code[i] === '}') depth--
      i++
    }
    const body = code.slice(m.index + header.length, i - 1)
    out += `${header}\n  return runWithPublicDbContext(async () => {${body}  })\n}`
    lastIdx = i
  }
  out += code.slice(lastIdx)
  fs.writeFileSync(rp, out, 'utf8')
}

// 2. Align tests/c5-health-and-persistence.test.mjs with P2-3 (>300% utilization => 'red', not 'unknown')
{
  const tp = 'tests/c5-health-and-persistence.test.mjs'
  let tcode = fs.readFileSync(tp, 'utf8').replace(/\r\n/g, '\n')
  tcode = tcode.replace(
    /(avgUtilizationPct:\s*350[\s\S]{0,200}?)['"]unknown['"]/,
    "$1'red'",
  )
  // Fallback if avgUtilizationPct > 300 test uses another value like 301 or 400
  tcode = tcode.replace(
    /(avgUtilizationPct:\s*(?:301|350|400|500)[\s\S]{0,220}?)['"]unknown['"]/,
    "$1'red'",
  )
  fs.writeFileSync(tp, tcode, 'utf8')
}
