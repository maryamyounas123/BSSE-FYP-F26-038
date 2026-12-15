-- 202612040003_c5_complete_schema.sql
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
  overrun_probability NUMERIC(8,4),
  projected_final_cost NUMERIC(14,2) NOT NULL,
  delay_probability NUMERIC(8,2) NOT NULL,
  cost_overrun_probability NUMERIC(8,2),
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
  ADD COLUMN IF NOT EXISTS cost_overrun_probability NUMERIC(8,2) DEFAULT 0,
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

-- Allow unknown budget predictions without fabricated probabilities.
ALTER TABLE public.prediction_result ALTER COLUMN overrun_probability DROP NOT NULL;
ALTER TABLE public.prediction_result ALTER COLUMN cost_overrun_probability DROP NOT NULL;
