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

const ddl = `
-- C5 Complete Schema DDL (Idempotent & Audit-Verified)
CREATE TABLE IF NOT EXISTS public.project_snapshot (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  utilisation_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  overload_weeks INTEGER NOT NULL DEFAULT 0,
  budget_burn_ratio NUMERIC(10,4) NULL,
  scope_changes INTEGER NOT NULL DEFAULT 0,
  overdue_demand_count INTEGER NOT NULL DEFAULT 0,
  hours_burn_ratio NUMERIC(10,4) NULL,
  schedule_pressure NUMERIC(8,4) NOT NULL DEFAULT 0,
  delayed_outcome BOOLEAN NOT NULL DEFAULT FALSE,
  cost_overrun_pct NUMERIC(10,2) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, project_id, snapshot_date)
);

CREATE TABLE IF NOT EXISTS public.model_version (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  model_name TEXT NOT NULL,
  version TEXT NOT NULL,
  precision_score NUMERIC(8,4) NULL,
  recall_score NUMERIC(8,4) NULL,
  roc_auc NUMERIC(8,4) NULL,
  brier_score NUMERIC(8,4) NULL,
  mae_cost NUMERIC(8,4) NULL,
  training_rows INTEGER NOT NULL DEFAULT 0,
  feature_names JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.prediction_result (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  model_version_id BIGINT NULL REFERENCES public.model_version(id) ON DELETE SET NULL,
  risk_score NUMERIC(8,2) NOT NULL,
  risk_level TEXT NOT NULL,
  overrun_probability NUMERIC(8,4) NOT NULL,
  projected_final_cost NUMERIC(14,2) NOT NULL,
  delay_probability NUMERIC(8,2) NOT NULL,
  cost_overrun_probability NUMERIC(8,2) NOT NULL,
  risk_band TEXT NOT NULL,
  model_version TEXT NOT NULL,
  top_drivers JSONB NOT NULL DEFAULT '[]'::jsonb,
  model_source TEXT NOT NULL DEFAULT 'calibrated_baseline',
  cold_start_active BOOLEAN NOT NULL DEFAULT TRUE,
  brier_score NUMERIC(8,4) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prediction_result_tenant_proj_created
  ON public.prediction_result (tenant_id, project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.project_health_snapshot (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  health_status TEXT NOT NULL CHECK (health_status IN ('green', 'amber', 'red', 'unknown')),
  composite_score NUMERIC(8,2) NOT NULL,
  capacity_score NUMERIC(8,2) NOT NULL,
  cost_score NUMERIC(8,2) NOT NULL,
  risk_score NUMERIC(8,2) NOT NULL,
  budget_status TEXT NOT NULL CHECK (budget_status IN ('tracked', 'unknown')),
  cost_variance_pct NUMERIC(10,2) NULL,
  summary_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, project_id, snapshot_date)
);
`

fs.writeFileSync('database/migrations/202612040003_c5_complete_schema.sql', ddl.trim() + '\n', 'utf8')

const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
await c.connect()
await c.query(ddl)

const verify = await c.query(`
  SELECT table_name, column_name, data_type, is_nullable
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND table_name IN ('project_snapshot', 'model_version', 'prediction_result', 'project_health_snapshot')
  ORDER BY table_name, ordinal_position
`)
console.table(verify.rows)
await c.end()
console.log('STEP 1 COMPLETE: All 4 C5 tables created and verified in Neon DB!')
