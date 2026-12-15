import fs from 'node:fs'

const pr = fs.readFileSync('src/app/api/projects/route.ts', 'utf8')
const pi = pr.indexOf('evaluateProjectHealth({')
console.log('=== projects/route.ts ===\n', pr.slice(pi - 60, pi + 450))

const rr = fs.readFileSync('src/app/api/reports/route.ts', 'utf8')
const ri = rr.indexOf('evaluateProjectHealth({')
console.log('=== reports/route.ts ===\n', rr.slice(ri - 60, ri + 450))

const dr = fs.readFileSync('src/app/api/dashboard/route.ts', 'utf8')
const di = dr.indexOf('healthCounts[health.status]')
console.log('=== dashboard/route.ts ===\n', dr.slice(di - 100, di + 1600))

const ui = fs.readFileSync('src/app/projects/delivery-risk/page.tsx', 'utf8').split('\n')
console.log('=== delivery-risk/page.tsx 346-440 ===\n', ui.slice(345, 440).map((l, idx) => `${idx + 346}: ${l}`).join('\n'))
