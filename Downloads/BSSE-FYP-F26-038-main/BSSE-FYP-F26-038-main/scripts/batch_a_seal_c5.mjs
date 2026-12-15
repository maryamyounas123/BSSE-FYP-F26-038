import fs from 'node:fs'

// 1. Fix src/lib/health-model.ts lines 85-115 so omitted riskScoreScale strictly defaults to '0-100'
{
  const p = 'src/lib/health-model.ts'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace(
    /const resolvedScale[\s\S]*?const normalizedRisk =[\s\S]*?;/,
    "const normalizedRisk = input.riskScoreScale === '0-1' ? rawRisk * 100 : rawRisk;",
  )
  code = code.replace(
    /const normalizedRisk =[\s\S]*?;/,
    "const normalizedRisk = input.riskScoreScale === '0-1' ? rawRisk * 100 : rawRisk;",
  )
  fs.writeFileSync(p, code, 'utf8')
}

// 2. Add hasSameOrigin CSRF check to predict-risk/route.ts, dashboard/route.ts, and projects/feasibility/route.ts
for (const p of [
  'src/app/api/projects/[id]/predict-risk/route.ts',
  'src/app/api/dashboard/route.ts',
  'src/app/api/projects/feasibility/route.ts',
]) {
  let code = fs.readFileSync(p, 'utf8')
  if (!code.includes('hasSameOrigin')) {
    code = code.replace(
      "import { getAuthUser",
      "import { getAuthUser, hasSameOrigin",
    )
    code = code.replace(
      "export async function POST(request: NextRequest",
      "export async function POST(request: NextRequest",
    )
    code = code.replace(
      /export async function POST\(([^)]*)\)\s*\{\s*return withRequestTenant\(request, async \(\) => \{/,
      `export async function POST($1) {\n  return withRequestTenant(request, async () => {\n    if (!hasSameOrigin(request)) {\n      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })\n    }`,
    )
    fs.writeFileSync(p, code, 'utf8')
  }
}

// 3. Replace bare `except:` in solver-service/risk_predictor.py with `except Exception:`
{
  const p = 'solver-service/risk_predictor.py'
  let code = fs.readFileSync(p, 'utf8')
  code = code.replace(/\bexcept\s*:/g, 'except Exception:')
  fs.writeFileSync(p, code, 'utf8')
}

console.log('Batch A applied!')
