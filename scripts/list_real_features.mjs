import fs from 'node:fs'
import path from 'node:path'

function walk(dir) {
  if (!fs.existsSync(dir)) return []
  let out = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name)
    if (e.isDirectory()) out = out.concat(walk(full))
    else out.push(full.replace(/\\/g, '/'))
  }
  return out
}

const pages = walk('src/app').filter((f) => f.endsWith('/page.tsx'))
console.log('=== ACTUAL UI PAGES IN YOUR PROJECT ===')
for (const p of pages) {
  const txt = fs.readFileSync(p, 'utf8')
  const h1 = txt.match(/<h1[^>]*>([\s\S]*?)<\/h1>/)?.[1]?.replace(/<[^>]+>/g, '').trim() || ''
  const route = p.replace(/^src\/app/, '').replace(/\/page\.tsx$/, '') || '/'
  console.log(`Route: ${route.padEnd(32)} | Title: ${h1}`)
}

const navFiles = walk('src/components').filter((f) => /nav|sidebar|layout|menu/i.test(f))
console.log('\n=== NAVIGATION / SIDEBAR LABELS ===')
for (const nf of navFiles) {
  const txt = fs.readFileSync(nf, 'utf8')
  const labels = [...txt.matchAll(/(?:label|title|name)\s*:\s*['"`]([^'"`]+)['"`]/g)].map((m) => m[1])
  if (labels.length) console.log(`${nf}:`, [...new Set(labels)].join(', '))
}
