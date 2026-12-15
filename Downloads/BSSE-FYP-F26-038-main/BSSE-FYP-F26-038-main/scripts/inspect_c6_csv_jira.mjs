import fs from 'node:fs'
import path from 'node:path'

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  let out = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out = out.concat(walk(full))
    else out.push(full.replace(/\\/g, '/'))
  }
  return out
}

const files = [
  ...walk('src/app/api/imports'),
  ...walk('src/app/api/integrations'),
  ...walk('src/app/imports'),
  ...walk('src/lib').filter((f) => /import|jira|csv/i.test(f)),
]

console.log('=== CSV & Jira Files Found ===')
for (const f of files) {
  const txt = fs.readFileSync(f, 'utf8')
  console.log(`- ${f} (${txt.split('\n').length} lines)`)
}
