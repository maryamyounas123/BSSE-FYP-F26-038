import fs from 'node:fs'
import path from 'node:path'
import { execSync } from 'node:child_process'

const zipName = 'portfolioiq-c5-delivery-risk-ml.zip'
const pkgDir = '.c5_pkg'

fs.rmSync(pkgDir, { recursive: true, force: true })
fs.rmSync(zipName, { force: true })

const files = [
  'solver-service/risk_predictor.py',
  'solver-service/feasibility_advisor.py',
  'solver-service/main.py',
  'solver-service/test_c5_ml.py',
  'database/migrations/202612040001_c5_ml_zero_masking.sql',
  'database/migrations/202612040002_c5_health_null_variance.sql',
  'src/lib/health-model.ts',
  'src/app/api/projects/[id]/predict-risk/route.ts',
  'src/app/api/dashboard/route.ts',
  'src/app/projects/delivery-risk/page.tsx',
  'src/app/projects/page.tsx',
  'tests/c5-health-ml.test.mjs',
]

let copied = 0
for (const rel of files) {
  if (fs.existsSync(rel)) {
    const dest = path.join(pkgDir, rel)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(rel, dest)
    copied++
    console.log('Added:', rel)
  } else {
    console.log('MISSING:', rel)
  }
}

execSync(`powershell -NoProfile -Command "Compress-Archive -Path '${pkgDir}\\*' -DestinationPath '${zipName}' -Force"`)
fs.rmSync(pkgDir, { recursive: true, force: true })

const stat = fs.statSync(zipName)
console.log(`\nDONE! ${zipName} created (${copied} files, ${stat.size} bytes, ${stat.mtime.toLocaleTimeString()})`)
