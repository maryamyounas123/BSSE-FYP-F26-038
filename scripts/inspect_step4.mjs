import fs from 'node:fs'

// 1. Inspect & patch src/lib/health-model.ts for out-of-range fail-closed guardrails
let hm = fs.readFileSync('src/lib/health-model.ts', 'utf8')
console.log('--- Current health-model.ts ---')
console.log(hm)

// 2. Inspect parseProject & filter in src/app/projects/page.tsx
let pp = fs.readFileSync('src/app/projects/page.tsx', 'utf8')
const idxParse = pp.indexOf('parseProject')
const idxFilter = pp.indexOf('healthStyles')
console.log('--- projects/page.tsx snippet ---')
console.log(pp.slice(Math.max(0, idxParse - 100), Math.min(pp.length, idxFilter + 900)))
