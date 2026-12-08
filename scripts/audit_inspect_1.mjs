import fs from 'node:fs'

console.log('=== 1. solver-service/feasibility_advisor.py ===')
console.log(fs.readFileSync('solver-service/feasibility_advisor.py', 'utf8').slice(0, 1200))

console.log('=== 2. solver-service/requirements.txt ===')
console.log(fs.readFileSync('solver-service/requirements.txt', 'utf8'))

console.log('=== 3. database/migrations files ===')
if (fs.existsSync('database/migrations')) {
  for (const f of fs.readdirSync('database/migrations').sort()) {
    if (f.includes('202612')) {
      console.log('---', f, '---')
      console.log(fs.readFileSync(`database/migrations/${f}`, 'utf8'))
    }
  }
}
