const { Pool } = require('pg')
require('dotenv').config({ path: '.env' })
const p = new Pool({ connectionString: process.env.DATABASE_URL })

async function run() {
  const client = await p.connect()
  await client.query(`SELECT set_config('app.auth_lookup', 'true', false)`)
  const users = await client.query(`SELECT id, tenant_id, name, email, role, status FROM users ORDER BY id LIMIT 20`)
  console.log('USERS:')
  for (const u of users.rows) {
    console.log(`  id=${u.id} tenant=${u.tenant_id} email=${u.email} role=${u.role} status=${u.status}`)
  }
  client.release()
  await p.end()
}
run().catch(e => { console.error('ERROR:', e.message); p.end() })
