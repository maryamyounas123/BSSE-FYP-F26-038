const { Pool } = require('pg')
require('dotenv').config({ path: '.env' })
const p = new Pool({ connectionString: process.env.DATABASE_URL })

async function run() {
  const client = await p.connect()
  await client.query(`SELECT set_config('app.auth_lookup', 'true', false)`)
  
  // Find the new test tenant
  const r = await client.query(`SELECT id, name, slug FROM tenants WHERE name='PortfolioIQ E2E Test Corp' LIMIT 1`)
  console.log('Test tenant:', JSON.stringify(r.rows))
  
  if (r.rows.length) {
    const tid = r.rows[0].id
    // Check tenant_settings
    const ts = await client.query(`SELECT * FROM tenant_settings WHERE tenant_id=$1`, [tid])
    console.log('Tenant settings rows:', ts.rowCount)
    
    // Check users
    const users = await client.query(`SELECT id, email, role, status FROM users WHERE tenant_id=$1`, [tid])
    console.log('Users:', JSON.stringify(users.rows))
    
    // Check if the workspace GET query works
    await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [String(tid)])
    const ws = await client.query(
      `SELECT t.name, t.slug, s.company_size FROM tenants t
       LEFT JOIN tenant_settings s ON s.tenant_id = t.id
       WHERE t.id = $1`, [tid]
    )
    console.log('Workspace query result:', JSON.stringify(ws.rows))
  }
  
  // Check imports error — jira_connections table
  const r2 = await p.query(`SELECT EXISTS(SELECT FROM pg_tables WHERE schemaname='public' AND tablename='jira_connections') AS e`)
  console.log('jira_connections exists:', r2.rows[0].e)
  
  // Check import_runs
  const r3 = await p.query(`SELECT EXISTS(SELECT FROM pg_tables WHERE schemaname='public' AND tablename='import_runs') AS e`)
  console.log('import_runs exists:', r3.rows[0].e)
  
  client.release()
  await p.end()
}
run().catch(e => { console.error('ERROR:', e.message); p.end() })
