const { Pool } = require('pg')
require('dotenv').config({ path: '.env' })
const p = new Pool({ connectionString: process.env.DATABASE_URL })

async function run() {
  // Check for C3/C5/P2 tables  
  const checks = [
    'project_health_snapshot',
    'prediction_result',
    'project_snapshot',
    'model_version',
    'import_row_error',
    'column_mapping',
  ]
  for (const t of checks) {
    const r = await p.query(
      `SELECT EXISTS (SELECT FROM pg_tables WHERE schemaname='public' AND tablename=$1) AS exists`,
      [t]
    )
    console.log(`TABLE ${t}: ${r.rows[0].exists ? 'EXISTS' : 'MISSING'}`)
  }

  // Check employees table columns
  const cols = await p.query(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='employees' AND table_schema='public' ORDER BY ordinal_position`
  )
  console.log('\nEMPLOYEES columns:', cols.rows.map(r => `${r.column_name}(${r.data_type})`).join(', '))

  // Check allocations constraints
  const constraints = await p.query(
    `SELECT conname, contype, pg_get_constraintdef(oid) AS def
     FROM pg_constraint WHERE conrelid = 'allocations'::regclass ORDER BY contype`
  )
  console.log('\nALLOCATIONS constraints:')
  for (const r of constraints.rows) {
    console.log(`  ${r.contype} ${r.conname}: ${r.def}`)
  }

  // Check allocations indexes
  const indexes = await p.query(
    `SELECT indexname, indexdef FROM pg_indexes WHERE tablename='allocations' AND schemaname='public'`
  )
  console.log('\nALLOCATIONS indexes:')
  for (const r of indexes.rows) {
    console.log(`  ${r.indexname}: ${r.indexdef}`)
  }

  // Check employee_skills columns  
  const escols = await p.query(
    `SELECT column_name, data_type FROM information_schema.columns WHERE table_name='employee_skills' AND table_schema='public' ORDER BY ordinal_position`
  )
  console.log('\nEMPLOYEE_SKILLS columns:', escols.rows.map(r => `${r.column_name}(${r.data_type})`).join(', '))

  // Check RLS on key tables
  const rls = await p.query(
    `SELECT relname, relrowsecurity, relforcerowsecurity
     FROM pg_class WHERE relname IN (
       'allocations','projects','employees','audit_events',
       'workspace_role_permissions','workspace_user_permissions',
       'recommendation_request','recommendation_result',
       'import_runs','what_if_scenarios'
     ) AND relkind='r' ORDER BY relname`
  )
  console.log('\nRLS STATUS (rowsecurity / forcerls):')
  for (const r of rls.rows) {
    console.log(`  ${r.relname}: rls=${r.relrowsecurity} force=${r.relforcerowsecurity}`)
  }

  // Check tenant count and get one tenant id for tests
  const tenants = await p.query(`SELECT id, name, slug FROM tenants ORDER BY id LIMIT 3`)
  console.log('\nTENANTS:', tenants.rows.map(r => `${r.id}:${r.name}(${r.slug})`).join(', '))

  await p.end()
}
run().catch(e => { console.error('ERROR:', e.message); p.end() })
