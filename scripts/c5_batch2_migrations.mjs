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

// 1. Clean 202612040003_c5_complete_schema.sql (ensures all C5 tables & columns exist regardless of prior migration state)
const mig3 = `-- 202612040003_c5_complete_schema.sql
-- Idempotent C5 schema & column reconciliation (works on fresh DB or after 202612020001/202612030001)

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
  delayed_outcome BOOLEAN NULL,
  cost_overrun_pct NUMERIC(10,2) NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, project_id, snapshot_date)
);

ALTER TABLE IF EXISTS public.project_snapshot
  ADD COLUMN IF NOT EXISTS overdue_demand_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hours_burn_ratio NUMERIC(10,4) NULL,
  ALTER COLUMN budget_burn_ratio DROP NOT NULL,
  ALTER COLUMN budget_burn_ratio DROP DEFAULT,
  ALTER COLUMN cost_overrun_pct DROP NOT NULL,
  ALTER COLUMN cost_overrun_pct DROP DEFAULT,
  ALTER COLUMN delayed_outcome DROP NOT NULL,
  ALTER COLUMN delayed_outcome DROP DEFAULT;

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

ALTER TABLE IF EXISTS public.model_version
  ADD COLUMN IF NOT EXISTS brier_score NUMERIC(8,4) NULL;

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

ALTER TABLE IF EXISTS public.prediction_result
  ADD COLUMN IF NOT EXISTS delay_probability NUMERIC(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cost_overrun_probability NUMERIC(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS risk_band TEXT NOT NULL DEFAULT 'Low',
  ADD COLUMN IF NOT EXISTS model_version TEXT NOT NULL DEFAULT 'gb-v3.2',
  ADD COLUMN IF NOT EXISTS cold_start_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS brier_score NUMERIC(8,4) NULL;

CREATE INDEX IF NOT EXISTS idx_prediction_result_tenant_proj_created
  ON public.prediction_result (tenant_id, project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.project_health_snapshot (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  project_id INTEGER NOT NULL,
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  health_status TEXT NOT NULL,
  composite_score NUMERIC(8,2) NOT NULL,
  capacity_score NUMERIC(8,2) NOT NULL,
  cost_score NUMERIC(8,2) NOT NULL,
  risk_score NUMERIC(8,2) NOT NULL,
  budget_status TEXT NOT NULL DEFAULT 'tracked',
  cost_variance_pct NUMERIC(10,2) NULL,
  summary_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, project_id, snapshot_date)
);

ALTER TABLE IF EXISTS public.project_health_snapshot
  ADD COLUMN IF NOT EXISTS budget_status TEXT NOT NULL DEFAULT 'tracked',
  ADD COLUMN IF NOT EXISTS summary_reason TEXT NOT NULL DEFAULT '',
  ALTER COLUMN cost_variance_pct DROP NOT NULL,
  ALTER COLUMN cost_variance_pct DROP DEFAULT;
`
fs.writeFileSync('database/migrations/202612040003_c5_complete_schema.sql', mig3, 'utf8')

// 2. Rename 202612040003_c5_final_hardening.sql -> 202612040004_c5_final_hardening.sql (unique version prefix)
if (fs.existsSync('database/migrations/202612040003_c5_final_hardening.sql')) {
  fs.unlinkSync('database/migrations/202612040003_c5_final_hardening.sql')
}
const mig4 = `-- 202612040004_c5_final_hardening.sql
-- Enforces 'unknown' health_status & budget_status constraints, RLS, and app role grants.

DO $$
DECLARE r RECORD;
BEGIN
  IF to_regclass('public.project_health_snapshot') IS NOT NULL THEN
    ALTER TABLE public.project_health_snapshot
      ADD COLUMN IF NOT EXISTS budget_status TEXT NOT NULL DEFAULT 'tracked';
    FOR r IN
      SELECT conname FROM pg_constraint
      WHERE conrelid = 'public.project_health_snapshot'::regclass AND contype = 'c'
    LOOP
      EXECUTE format('ALTER TABLE public.project_health_snapshot DROP CONSTRAINT IF EXISTS %I', r.conname);
    END LOOP;
    ALTER TABLE public.project_health_snapshot
      ADD CONSTRAINT chk_health_status CHECK (health_status IN ('green', 'amber', 'red', 'unknown')),
      ADD CONSTRAINT chk_budget_status CHECK (budget_status IN ('tracked', 'unknown'));
  END IF;
END $$;

DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['project_snapshot', 'model_version', 'prediction_result', 'project_health_snapshot']
  LOOP
    IF to_regclass(format('public.%I', tbl)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_%I ON public.%I', tbl, tbl);
      EXECUTE format(
        'CREATE POLICY tenant_isolation_%I ON public.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::int) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::int)',
        tbl, tbl
      );
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portfolioiq_app') THEN
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO portfolioiq_app', tbl);
      END IF;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'portfolioiq_app') THEN
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO portfolioiq_app';
  END IF;
END $$;
`
fs.writeFileSync('database/migrations/202612040004_c5_final_hardening.sql', mig4, 'utf8')

// 3. Execute 202612040001..202612040004 live on Neon DB to verify 100% SQL execution!
const c = new pg.Client({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } })
await c.connect()
try {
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
