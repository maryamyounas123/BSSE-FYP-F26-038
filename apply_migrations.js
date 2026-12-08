// Apply pending migrations that are safe to run as app user
// (ones that only need CREATE TABLE IF NOT EXISTS)
const { Pool } = require('pg')
const fs = require('fs')
require('dotenv').config({ path: '.env' })

const p = new Pool({ connectionString: process.env.DATABASE_URL })

async function run() {
  const client = await p.connect()
  try {
    // Set auth_lookup and tenant_create to allow DDL operations
    await client.query(`SELECT set_config('app.auth_lookup', 'true', false)`)
    await client.query(`SELECT set_config('app.tenant_create', 'true', false)`)

    // Migration 1: portfolio_health
    console.log('Applying 202612020001_portfolio_health.sql...')
    const sql1 = fs.readFileSync('database/migrations/202612020001_portfolio_health.sql', 'utf8')
    try {
      await client.query(sql1)
      console.log('  SUCCESS: project_health_snapshot table created')
    } catch(e) {
      console.log('  PARTIAL (may need owner role):', e.message.slice(0, 120))
    }

    // Migration for prediction_result table (from C5)
    console.log('\nApplying prediction_result table...')
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS public.prediction_result (
          id BIGSERIAL PRIMARY KEY,
          tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
          project_id INTEGER NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
          risk_score NUMERIC(5,2) NOT NULL,
          delay_probability NUMERIC(5,2) NOT NULL,
          cost_overrun_probability NUMERIC(5,2) NOT NULL,
          projected_final_cost NUMERIC(16,2) NOT NULL DEFAULT 0,
          risk_band VARCHAR(16) NOT NULL,
          model_version VARCHAR(64) NOT NULL DEFAULT 'gb-v1.1',
          top_drivers JSONB NOT NULL DEFAULT '[]',
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `)
      console.log('  SUCCESS: prediction_result table created')
    } catch(e) {
      console.log('  ERROR:', e.message.slice(0, 120))
    }

    // Add RLS to prediction_result
    try {
      await client.query(`ALTER TABLE public.prediction_result ENABLE ROW LEVEL SECURITY`)
      await client.query(`ALTER TABLE public.prediction_result FORCE ROW LEVEL SECURITY`)
      await client.query(`
        DROP POLICY IF EXISTS tenant_isolation_prediction_result ON public.prediction_result;
        CREATE POLICY tenant_isolation_prediction_result ON public.prediction_result
          USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer)
          WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer)
      `)
      await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON public.prediction_result TO portfolioiq_app`)
      await client.query(`GRANT USAGE, SELECT ON SEQUENCE public.prediction_result_id_seq TO portfolioiq_app`)
      console.log('  SUCCESS: prediction_result RLS + grants done')
    } catch(e) {
      console.log('  RLS ERROR:', e.message.slice(0, 120))
    }

    // Add index on prediction_result
    try {
      await client.query(`
        CREATE INDEX IF NOT EXISTS idx_prediction_result_tenant_project
          ON public.prediction_result (tenant_id, project_id, created_at DESC)
      `)
      console.log('  SUCCESS: prediction_result index created')
    } catch(e) {
      console.log('  INDEX ERROR:', e.message.slice(0, 120))
    }

    // Verify tables now exist
    const check = await client.query(`
      SELECT tablename FROM pg_tables 
      WHERE schemaname='public' 
      AND tablename IN ('project_health_snapshot','prediction_result')
      ORDER BY tablename
    `)
    console.log('\nVerification — tables now exist:', check.rows.map(r => r.tablename).join(', '))

  } finally {
    client.release()
    await p.end()
  }
}
run().catch(e => { console.error('FATAL:', e.message); p.end() })
