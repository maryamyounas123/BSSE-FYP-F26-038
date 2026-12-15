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

const ownerUrl =
  process.env.DATABASE_OWNER_URL ||
  process.env.DIRECT_URL ||
  process.env.POSTGRES_URL_NON_POOLING ||
  process.env.DATABASE_URL

const c = new pg.Client({ connectionString: ownerUrl, ssl: { rejectUnauthorized: false } })
await c.connect()
try {
  const who = await c.query('SELECT current_user')
  console.log('Connected as:', who.rows[0].current_user)
  for (const f of [
    '202612040001_c5_ml_zero_masking.sql',
    '202612040002_c5_health_null_variance.sql',
    '202612040003_c5_complete_schema.sql',
    '202612040004_c5_final_hardening.sql',
  ]) {
    await c.query(fs.readFileSync(`database/migrations/${f}`, 'utf8'))
    console.log('Applied & Verified SQL:', f)
  }
} finally {
  await c.end()
}
