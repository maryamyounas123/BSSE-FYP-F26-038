import fs from 'node:fs'
import path from 'node:path'

const root = process.cwd()

// 1. Check middleware / proxy at root or src
for (const f of ['middleware.ts', 'src/middleware.ts', 'proxy.ts', 'src/proxy.ts']) {
  const full = path.join(root, f)
  if (fs.existsSync(full)) {
    console.log('=== AUTH PROXY/MIDDLEWARE FOUND:', f, '===')
    console.log(fs.readFileSync(full, 'utf8'))
  }
}

// 2. Scan all page.tsx files in src/app
function walkPages(dir) {
  let out = []
  if (!fs.existsSync(dir)) return out
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (e.isDirectory()) out = out.concat(walkPages(f))
    else if (e.name === 'page.tsx') out.push(f)
  }
  return out
}

const pages = walkPages(path.join(root, 'src/app'))
console.log(`\n=== TOTAL PAGES: ${pages.length} ===`)
for (const p of pages) {
  const rel = path.relative(path.join(root, 'src/app'), p).replace(/\\/g, '/')
  const src = fs.readFileSync(p, 'utf8')
  const hasServerAuth = /getAuthUser|redirect\(|cookies\(|requireRole|requireAuth/.test(src)
  const isClient = /^['"]use client['"]/.test(src.trim())
  console.log(`${hasServerAuth ? '[SERVER-GUARDED]' : isClient ? '[CLIENT-PAGE]   ' : '[PUBLIC/SHELL]  '} /${rel.replace(/\/?page\.tsx$/, '')}`)
}
