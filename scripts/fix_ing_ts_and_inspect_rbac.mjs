import fs from 'node:fs'

// 1. Fix TS7022 implicit-any circular type on issueResp & issueJson in src/lib/ingestion.ts
{
  const p = 'src/lib/ingestion.ts'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace(
    'const issueResp = await fetch(`${baseUrl}/rest/api/3/search/jql`, {',
    'const issueResp: Response = await fetch(`${baseUrl}/rest/api/3/search/jql`, {',
  )
  code = code.replace(
    'const issueJson = await issueResp.json()',
    'const issueJson = (await issueResp.json()) as { issues?: Array<Record<string, unknown>>; nextPageToken?: string }',
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 2. Inspect top 35 lines of the 8 routes missing RBAC/tenant wrapper + team-recommendations INSERT
const targets = [
  'src/app/api/people/route.ts',
  'src/app/api/people/[id]/route.ts',
  'src/app/api/workspace/route.ts',
  'src/app/api/permissions/route.ts',
  'src/app/api/capacity/overloads/route.ts',
  'src/app/api/allocations/check/route.ts',
  'src/app/api/leave/route.ts',
  'src/app/api/leave/[id]/route.ts',
  'src/app/api/team-recommendations/route.ts',
]
for (const f of targets) {
  console.log('=== ' + f + ' ===')
  console.log(fs.readFileSync(f, 'utf8').split('\n').slice(0, 40).join('\n'))
}
