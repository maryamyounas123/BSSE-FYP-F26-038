import fs from 'node:fs'
const s = fs.readFileSync('src/app/projects/page.tsx', 'utf8')
console.log(s.slice(s.indexOf('New project')))
