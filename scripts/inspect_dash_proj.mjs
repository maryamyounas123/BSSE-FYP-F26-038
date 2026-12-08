import fs from 'node:fs'
const dr = fs.readFileSync('src/app/api/dashboard/route.ts', 'utf8').split('\n')
console.log('=== dashboard/route.ts 370..450 ===\n' + dr.slice(369, 450).map((l, i) => `${i + 370}: ${l}`).join('\n'))
const pr = fs.readFileSync('src/app/api/projects/route.ts', 'utf8').split('\n')
console.log('=== projects/route.ts 105..165 ===\n' + pr.slice(104, 165).map((l, i) => `${i + 105}: ${l}`).join('\n'))
