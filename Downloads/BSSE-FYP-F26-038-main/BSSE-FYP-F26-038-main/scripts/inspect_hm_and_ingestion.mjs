import fs from 'node:fs'
const hm = fs.readFileSync('src/lib/health-model.ts', 'utf8').split('\n')
console.log('=== health-model.ts 80..135 ===\n' + hm.slice(79, 135).map((l, i) => `${i + 80}: ${l}`).join('\n'))
const ing = fs.readFileSync('src/lib/ingestion.ts', 'utf8')
console.log('=== ingestion.ts lines ===', ing.split('\n').length)
console.log(ing)
