import fs from 'node:fs'

// 1. Add explicit authorizeApiRequest(request, 'workspace.manage') to src/app/api/permissions/route.ts
{
  const p = 'src/app/api/permissions/route.ts'
  let code = fs.readFileSync(p, 'utf8')
  if (!code.includes('authorizeApiRequest')) {
    code = code.replace(
      "import { PERMISSION_CATALOG } from '@/lib/permissions'",
      "import { PERMISSION_CATALOG } from '@/lib/permissions'\nimport { authorizeApiRequest } from '@/lib/api-permission-guard'",
    )
    code = code.replace(
      /export async function (GET|POST|PUT|PATCH)\(request: NextRequest\)\s*\{\s*return withRequestTenant\(request, async \(\) => \{/g,
      `export async function $1(request: NextRequest) {\n  return withRequestTenant(request, async () => {\n    const authError = await authorizeApiRequest(request, 'workspace.manage')\n    if (authError) return authError`,
    )
    fs.writeFileSync(p, code, 'utf8')
  }
}

// 2. Inspect team_requirements INSERT in src/app/api/team-recommendations/route.ts and inject tenant_id if omitted
{
  const p = 'src/app/api/team-recommendations/route.ts'
  let code = fs.readFileSync(p, 'utf8')
  const match = code.match(/INSERT INTO team_requirements\s*\(([\s\S]*?)\)\s*VALUES\s*\(([\s\S]*?)\)/i)
  if (match && !/tenant_id/i.test(match[1])) {
    console.log('Found team_requirements INSERT without tenant_id:', match[0].slice(0, 140))
    code = code.replace(
      /INSERT INTO team_requirements\s*\(\s*project_id,/i,
      'INSERT INTO team_requirements (tenant_id, project_id,',
    )
    // Shift $1..$N placeholders by +1 and prepend user.tenantId
    code = code.replace(
      /(INSERT INTO team_requirements \(tenant_id, project_id[\s\S]*?VALUES\s*\()([\s\S]*?)(\)\s*RETURNING[\s\S]*?`)\s*,\s*\[([\s\S]*?)\]/i,
      (_, prefix, vals, suffix, params) => {
        const shiftedVals = vals.replace(/\$(\d+)/g, (__, n) => `$${Number(n) + 1}`)
        return `${prefix}$1, ${shiftedVals}${suffix}, [user.tenantId, ${params}]`
      },
    )
    fs.writeFileSync(p, code, 'utf8')
  }
}
