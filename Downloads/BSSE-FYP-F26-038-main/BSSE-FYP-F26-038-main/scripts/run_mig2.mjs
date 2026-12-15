import fs from 'node:fs'
import pg from 'pg'

for (const f of ['.env.local', '.env']) {
  if (fs.existsSync(f)) {
    for (const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
    }
  }
}

const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
await c.connect()
await c.query(fs.readFileSync('database/migrations/202612040002_c5_health_null_variance.sql', 'utf8'))
await c.end()
console.log('Migration 0002 applied!')
