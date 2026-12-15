import fs from 'node:fs'

console.log('=== feasibility_advisor.py defs ===')
const fa = fs.readFileSync('solver-service/feasibility_advisor.py', 'utf8')
console.log(fa.split('\n').filter((l) => l.startsWith('def ')).join('\n'))

console.log('=== projects/route.ts health snippet ===')
const pr = fs.readFileSync('src/app/api/projects/route.ts', 'utf8')
const pi = pr.indexOf('evaluateProjectHealth')
console.log(pr.slice(Math.max(0, pi - 250), pi + 500))

console.log('=== reports/route.ts health snippet ===')
const rr = fs.readFileSync('src/app/api/reports/route.ts', 'utf8')
const ri = rr.indexOf('evaluateProjectHealth')
console.log(rr.slice(Math.max(0, ri - 250), ri + 500))

console.log('=== dashboard/route.ts unknown/trend snippet ===')
const dr = fs.readFileSync('src/app/api/dashboard/route.ts', 'utf8')
const di = dr.indexOf('healthCounts')
console.log(dr.slice(Math.max(0, di - 200), di + 1500))

console.log('=== delivery-risk/page.tsx lines 135-230 & 300-340 ===')
const ui = fs.readFileSync('src/app/projects/delivery-risk/page.tsx', 'utf8').split('\n')
console.log(ui.slice(130, 230).map((l, idx) => `${idx + 131}: ${l}`).join('\n'))
console.log('---')
console.log(ui.slice(295, 345).map((l, idx) => `${idx + 296}: ${l}`).join('\n'))
