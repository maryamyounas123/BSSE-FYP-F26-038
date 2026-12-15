import fs from 'node:fs'
const lines = fs.readFileSync('src/app/api/projects/[id]/predict-risk/route.ts', 'utf8').split('\n')
console.log('=== 1..60 ===\n' + lines.slice(0, 60).map((l, i) => `${i + 1}: ${l}`).join('\n'))
console.log('=== 300..445 ===\n' + lines.slice(299, 445).map((l, i) => `${i + 300}: ${l}`).join('\n'))
