-- C5 Follow-Up Hardening: Allow NULL cost_variance_pct on project_health_snapshot
ALTER TABLE IF EXISTS public.project_health_snapshot
  ALTER COLUMN cost_variance_pct DROP NOT NULL,
  ALTER COLUMN cost_variance_pct DROP DEFAULT;
