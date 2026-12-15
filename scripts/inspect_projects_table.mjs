import fs from 'node:fs'
const f = 'src/app/projects/page.tsx'
let s = fs.readFileSync(f, 'utf8')
console.log(s.slice(s.indexOf('<tbody'), s.indexOf('</tbody>') + 8))
