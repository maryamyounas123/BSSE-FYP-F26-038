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
const res = await c.query(`
  SELECT table_name, COUNT(*)::int AS col_count
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('project_snapshot', 'model_version', 'prediction_result', 'project_health_snapshot')
  GROUP BY table_name
  ORDER BY table_name
`)
console.table(res.rows)
await c.end()
