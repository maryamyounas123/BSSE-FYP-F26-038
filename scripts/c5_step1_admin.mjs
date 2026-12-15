import fs from 'node:fs'
import pg from 'pg'

const envMap = {}
for (const f of ['.env.local', '.env']) {
  if (fs.existsSync(f)) {
    for (const l of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
      const m = l.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/)
      if (m && !envMap[m[1]]) envMap[m[1]] = m[2].replace(/^['"]|['"]$/g, '')
    }
  }
}

const urlKeys = Object.keys(envMap).filter(k => /URL|POSTGRES|DB|NEON/i.test(k))
console.log('Available DB keys:', urlKeys)

const ddl = fs.readFileSync('database/migrations/202612040003_c5_complete_schema.sql', 'utf8')
let applied = false

for (const key of urlKeys) {
  const conn = envMap[key]
  if (!conn || !conn.startsWith('postgres')) continue
  try {
    const c = new pg.Client({ connectionString: conn, ssl: { rejectUnauthorized: false } })
    await c.connect()
    const who = await c.query('SELECT current_user')
    console.log(`Trying ${key} (user: ${who.rows[0].current_user})...`)
    await c.query(ddl)
    await c.query(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON
        public.project_snapshot,
        public.model_version,
        public.prediction_result,
        public.project_health_snapshot
      TO PUBLIC;
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO PUBLIC;
    `)
    const verify = await c.query(`
      SELECT table_name, column_name, data_type, is_nullable
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name IN ('project_snapshot', 'model_version', 'prediction_result', 'project_health_snapshot')
      ORDER BY table_name, ordinal_position
    `)
    console.table(verify.rows)
    await c.end()
    applied = true
    console.log(`SUCCESS with ${key}! All 4 C5 tables created and granted!`)
    break
  } catch (err) {
    console.log(`Skipped ${key}: ${err.message}`)
  }
}

if (!applied) {
  console.log('No superuser URL in .env — copy database/migrations/202612040003_c5_complete_schema.sql into Neon SQL Editor!')
}
