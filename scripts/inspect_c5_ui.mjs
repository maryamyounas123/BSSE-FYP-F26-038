import fs from 'node:fs'
console.log('=== DASHBOARD ROUTE ===')
console.log(fs.readFileSync('src/app/api/dashboard/route.ts', 'utf8'))
console.log('=== DELIVERY-RISK PAGE ===')
console.log(fs.readFileSync('src/app/projects/delivery-risk/page.tsx', 'utf8'))
