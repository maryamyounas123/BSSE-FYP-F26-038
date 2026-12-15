import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()

// 1. Fix health/route.ts and onboarding/options/route.ts (no-param GET handlers)
for (const rel of ['src/app/api/health/route.ts', 'src/app/api/onboarding/options/route.ts']) {
  const full = path.join(root, rel)
  let s = fs.readFileSync(full, 'utf8')
  s = s.replace("import { withRequestTenant } from '@/lib/auth'\n", '')
  s = s.replace(/return withRequestTenant\(request as any, async \(\) => \{([\s\S]*)\}\)\s*\}\s*$/, '$1}\n')
  fs.writeFileSync(full, s, 'utf8')
}

// 2. Fix exact_headcount in src/app/api/team-recommendations/route.ts (parseConstraints + payload)
const trFile = path.join(root, 'src/app/api/team-recommendations/route.ts')
let tr = fs.readFileSync(trFile, 'utf8')
tr = tr.replace(
  /hours_per_week:\s*number\s*\|\s*null\s*;?\s*\}/,
  'hours_per_week: number | null; exact_headcount: boolean }'
)
tr = tr.replace(
  /hours_per_week:\s*[^,\n]+,/,
  (m) => `${m}\n    exact_headcount: typeof raw?.exact_headcount === 'boolean' ? raw.exact_headcount : true,`
)
tr = tr.replace(
  'exact_headcount: typeof constraints.exact_headcount === "boolean" ? constraints.exact_headcount : true,',
  'exact_headcount: constraints.exact_headcount,'
)
fs.writeFileSync(trFile, tr, 'utf8')

// 3. Clean up `as any` in wrapped routes so ESLint/TS stays spotless
function walk(dir) {
  let out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) out = out.concat(walk(f))
    else if (e.name === 'route.ts') out.push(f)
  }
  return out
}
for (const f of walk(path.join(root, 'src/app/api'))) {
  let s = fs.readFileSync(f, 'utf8')
  if (s.includes('withRequestTenant(')) {
    s = s.replace(/withRequestTenant\(([a-zA-Z0-9_]+)\s+as\s+any,/g, 'withRequestTenant($1,')
    fs.writeFileSync(f, s, 'utf8')
  }
}
console.log('Fixed all 3 files and cleaned route wrappers.')
