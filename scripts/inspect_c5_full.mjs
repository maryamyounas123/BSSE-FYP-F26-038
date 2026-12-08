import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const targets = [
  'solver-service/main.py',
  'solver-service/risk_predictor.py',
  'src/lib/health-model.ts',
  'src/app/api/projects/[id]/predict-risk/route.ts',
  'src/app/projects/delivery-risk/page.tsx',
]

for (const rel of targets) {
  const full = path.join(root, rel)
  console.log('\n====================', rel, '====================')
  if (fs.existsSync(full)) {
    console.log(fs.readFileSync(full, 'utf8'))
  } else {
    console.log('[MISSING FILE]')
  }
}
