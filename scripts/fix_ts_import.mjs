import fs from 'node:fs'
const p = 'src/app/api/projects/[id]/predict-risk/route.ts'
let code = fs.readFileSync(p, 'utf8')
code = code.replace(/\bisManagerRole\b/g, 'isManager')
fs.writeFileSync(p, code, 'utf8')
