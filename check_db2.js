// Run as DB owner (bypass RLS) to check tenant data and pending migrations
const { Pool } = require('pg')
require('dotenv').config({ path: '.env' })
const p = new Pool({ connectionString: process.env.DATABASE_URL })

async function run() {
  // We need to bypass RLS to see tenants — set auth_lookup mode
  const client = await p.connect()
  try {
    await client.query(`SELECT set_config('app.auth_lookup', 'true', false)`)
    
    const tenants = await client.query(`SELECT id, name, slug FROM tenants ORDER BY id LIMIT 5`)
    console.log('TENANTS:', JSON.stringify(tenants.rows))
    
    if (tenants.rows.length > 0) {
      const tid = tenants.rows[0].id
      await client.query(`SELECT set_config('app.tenant_id', $1, false)`, [String(tid)])
      
      const emp = await client.query(`SELECT COUNT(*) AS cnt FROM employees WHERE tenant_id=$1`, [tid])
      const proj = await client.query(`SELECT COUNT(*) AS cnt FROM projects WHERE tenant_id=$1`, [tid])
      const alloc = await client.query(`SELECT COUNT(*) AS cnt FROM allocations WHERE tenant_id=$1`, [tid])
      const skills = await client.query(`SELECT COUNT(*) AS cnt FROM skills`)
      
      console.log(`Tenant ${tid} data: employees=${emp.rows[0].cnt}, projects=${proj.rows[0].cnt}, allocations=${alloc.rows[0].cnt}`)
      console.log(`Skills catalog: ${skills.rows[0].cnt}`)
      
      // Check users
      const users = await client.query(
        `SELECT id, name, role, status FROM users WHERE tenant_id=$1 ORDER BY id LIMIT 5`, [tid]
      )
      console.log('USERS:', JSON.stringify(users.rows))

      // Sample employee with hourly_rate  
      const empSample = await client.query(
        `SELECT id, name, role, weekly_capacity, hourly_rate FROM employees WHERE tenant_id=$1 LIMIT 3`, [tid]
      )
      console.log('SAMPLE EMPLOYEES:', JSON.stringify(empSample.rows))

      // Check recommendation_request data
      await client.query(`SELECT set_config('app.auth_lookup', 'false', false)`)
      const rr = await client.query(
        `SELECT COUNT(*) AS cnt FROM recommendation_request WHERE tenant_id=$1`, [tid]
      )
      console.log(`recommendation_request rows for tenant ${tid}: ${rr.rows[0].cnt}`)
    }
    
    // Check project_health_snapshot existence
    const ph = await client.query(
      `SELECT EXISTS(SELECT FROM pg_tables WHERE schemaname='public' AND tablename='project_health_snapshot') AS e`
    )
    console.log('project_health_snapshot exists:', ph.rows[0].e)
    
    // Check prediction_result
    const pr = await client.query(
      `SELECT EXISTS(SELECT FROM pg_tables WHERE schemaname='public' AND tablename='prediction_result') AS e`
    )
    console.log('prediction_result exists:', pr.rows[0].e)
    
  } finally {
    client.release()
    await p.end()
  }
}
run().catch(e => { console.error('ERROR:', e.message, e.stack); p.end() })
