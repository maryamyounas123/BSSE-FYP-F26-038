-- C5 ML Schema Hardening: Prevent zero-masking on unknown-budget project snapshots
ALTER TABLE IF EXISTS public.project_snapshot
  ALTER COLUMN budget_burn_ratio DROP NOT NULL,
  ALTER COLUMN budget_burn_ratio DROP DEFAULT,
  ALTER COLUMN cost_overrun_pct DROP NOT NULL,
  ALTER COLUMN cost_overrun_pct DROP DEFAULT;

ALTER TABLE IF EXISTS public.prediction_result
  ADD COLUMN IF NOT EXISTS cold_start_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS brier_score NUMERIC(6, 4);
