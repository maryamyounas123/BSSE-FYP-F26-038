
-- 202612030001_complete_audit_schema.sql
-- Reconciles P2, C5, C6 and C1 schema with the baseline and later migrations.

BEGIN;

-- 1. P2: Portfolio health snapshots
CREATE TABLE IF NOT EXISTS public.project_health_snapshot (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  health_status TEXT NOT NULL CHECK (health_status IN ('green', 'amber', 'red')),
  composite_score NUMERIC(8,2) NOT NULL,
  capacity_score NUMERIC(8,2) NOT NULL DEFAULT 100,
  cost_score NUMERIC(8,2) NOT NULL DEFAULT 100,
  risk_score NUMERIC(8,2) NOT NULL DEFAULT 100,
  budget_status TEXT NOT NULL DEFAULT 'tracked',
  cost_variance_pct NUMERIC(10,2),
  summary_reason TEXT NOT NULL DEFAULT '',
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, project_id, snapshot_date)
);

ALTER TABLE public.project_health_snapshot
  ADD COLUMN IF NOT EXISTS budget_status TEXT NOT NULL DEFAULT 'tracked',
  ADD COLUMN IF NOT EXISTS cost_variance_pct NUMERIC(10,2),
  ADD COLUMN IF NOT EXISTS summary_reason TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS idx_project_health_snapshot_tenant_date
  ON public.project_health_snapshot (tenant_id, snapshot_date DESC, project_id);

-- 2. C5: Historical project snapshots
CREATE TABLE IF NOT EXISTS public.project_snapshot (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  utilisation_pct NUMERIC(8,2) NOT NULL DEFAULT 0,
  overload_weeks INTEGER NOT NULL DEFAULT 0,
  budget_burn_ratio NUMERIC(10,4),
  scope_changes INTEGER NOT NULL DEFAULT 0,
  overdue_demand_count INTEGER NOT NULL DEFAULT 0,
  hours_burn_ratio NUMERIC(10,4),
  schedule_pressure NUMERIC(8,4) NOT NULL DEFAULT 0,
  delayed_outcome BOOLEAN,
  cost_overrun_pct NUMERIC(10,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, project_id, snapshot_date)
);

ALTER TABLE public.project_snapshot
  ADD COLUMN IF NOT EXISTS overdue_demand_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS hours_burn_ratio NUMERIC(10,4);

CREATE INDEX IF NOT EXISTS idx_project_snapshot_tenant_project
  ON public.project_snapshot (tenant_id, project_id, snapshot_date DESC);

-- 3. C5: ML model versions
CREATE TABLE IF NOT EXISTS public.model_version (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  model_name TEXT NOT NULL DEFAULT 'delivery-risk-gbdt',
  version TEXT NOT NULL,
  algorithm TEXT NOT NULL DEFAULT 'GradientBoostingClassifier + GradientBoostingRegressor',
  precision_score NUMERIC(8,4),
  recall_score NUMERIC(8,4),
  roc_auc NUMERIC(8,4),
  brier_score NUMERIC(8,4),
  mae_cost NUMERIC(12,4),
  training_rows INTEGER NOT NULL DEFAULT 0,
  feature_names JSONB NOT NULL DEFAULT '[]'::jsonb,
  trained_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

ALTER TABLE public.model_version
  ADD COLUMN IF NOT EXISTS brier_score NUMERIC(8,4),
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_model_version_tenant_active
  ON public.model_version (tenant_id, is_active, trained_at DESC);

-- 4. C5: Risk prediction results
CREATE TABLE IF NOT EXISTS public.prediction_result (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  model_version_id BIGINT REFERENCES public.model_version(id) ON DELETE SET NULL,
  risk_score NUMERIC(8,2) NOT NULL,
  risk_level TEXT NOT NULL CHECK (risk_level IN ('Low', 'Medium', 'High', 'Critical')),
  overrun_probability NUMERIC(8,4) DEFAULT 0,
  projected_final_cost NUMERIC(14,2),
  delay_probability NUMERIC(8,2) NOT NULL DEFAULT 0,
  cost_overrun_probability NUMERIC(8,2) DEFAULT 0,
  risk_band VARCHAR(20) NOT NULL DEFAULT 'Low',
  model_version VARCHAR(120) NOT NULL DEFAULT 'gb-v3.2',
  top_drivers JSONB NOT NULL DEFAULT '[]'::jsonb,
  model_source TEXT NOT NULL DEFAULT 'ml',
  cold_start_active BOOLEAN NOT NULL DEFAULT TRUE,
  brier_score NUMERIC(8,4),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.prediction_result
  ADD COLUMN IF NOT EXISTS delay_probability NUMERIC(8,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS cost_overrun_probability NUMERIC(8,2) DEFAULT 0,
  ADD COLUMN IF NOT EXISTS risk_band VARCHAR(20) NOT NULL DEFAULT 'Low',
  ADD COLUMN IF NOT EXISTS model_version VARCHAR(120) NOT NULL DEFAULT 'gb-v3.2',
  ADD COLUMN IF NOT EXISTS cold_start_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS brier_score NUMERIC(8,4);

CREATE INDEX IF NOT EXISTS idx_prediction_result_tenant_project
  ON public.prediction_result (tenant_id, project_id, created_at DESC);

-- 5. C6: Use the existing baseline import_runs table.
-- Do not create a second singular import_run table.
ALTER TABLE public.import_runs
  ADD COLUMN IF NOT EXISTS rolled_back_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.import_row_error (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  import_run_id BIGINT NOT NULL REFERENCES public.import_runs(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL,
  raw_data JSONB NOT NULL DEFAULT '{}'::jsonb,
  field_name TEXT,
  error_message TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_import_row_error_run
  ON public.import_row_error (tenant_id, import_run_id, row_number);

CREATE TABLE IF NOT EXISTS public.column_mapping (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL DEFAULT 'csv',
  entity_type TEXT NOT NULL DEFAULT 'allocations',
  mapping_name TEXT NOT NULL,
  mappings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, source_type, entity_type, mapping_name)
);

-- 6. Enable and force tenant isolation.
DO $$
DECLARE
  tbl TEXT;
  policy_name TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'project_health_snapshot',
    'project_snapshot',
    'model_version',
    'prediction_result',
    'import_runs',
    'import_row_error',
    'column_mapping',
    'jira_connections'
  ]
  LOOP
    policy_name := 'tenant_isolation_' || tbl;

    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', policy_name, tbl);

    EXECUTE format(
      'CREATE POLICY %I ON public.%I
       USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::integer)
       WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::integer)',
      policy_name,
      tbl
    );
  END LOOP;
END $$;

-- 7. C1: Safely merge duplicate allocations within the same tenant.
-- Refuse to continue if merging would create an invalid weekly allocation.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM public.allocations
    WHERE allocation_hours <= 0 OR allocation_hours > 168
  ) THEN
    RAISE EXCEPTION
      'Cannot apply allocation constraints: existing allocation_hours values are outside (0, 168].';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.allocations
    GROUP BY tenant_id, employee_id, project_id, week_start
    HAVING COUNT(*) > 1 AND SUM(allocation_hours) > 168
  ) THEN
    RAISE EXCEPTION
      'Cannot merge duplicate allocations: at least one tenant/project/week total exceeds 168 hours. Resolve these records before retrying.';
  END IF;
END $$;

WITH agg AS (
  SELECT
    tenant_id,
    employee_id,
    project_id,
    week_start,
    MAX(id) AS keep_id,
    SUM(allocation_hours) AS total_hours
  FROM public.allocations
  GROUP BY tenant_id, employee_id, project_id, week_start
  HAVING COUNT(*) > 1
)
UPDATE public.allocations AS a
SET allocation_hours = agg.total_hours
FROM agg
WHERE a.id = agg.keep_id
  AND a.tenant_id = agg.tenant_id;

DELETE FROM public.allocations AS a
USING public.allocations AS b
WHERE a.tenant_id = b.tenant_id
  AND a.employee_id = b.employee_id
  AND a.project_id = b.project_id
  AND a.week_start = b.week_start
  AND a.id < b.id;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'allocations_hours_positive_check'
      AND conrelid = 'public.allocations'::regclass
  ) THEN
    ALTER TABLE public.allocations
      ADD CONSTRAINT allocations_hours_positive_check
      CHECK (allocation_hours > 0 AND allocation_hours <= 168);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'allocations_tenant_emp_proj_week_uniq'
      AND conrelid = 'public.allocations'::regclass
  ) THEN
    ALTER TABLE public.allocations
      ADD CONSTRAINT allocations_tenant_emp_proj_week_uniq
      UNIQUE (tenant_id, employee_id, project_id, week_start);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_allocations_employee_week_start
  ON public.allocations (employee_id, week_start);


-- Allow unknown budget predictions without fabricated probabilities.
ALTER TABLE public.prediction_result ALTER COLUMN overrun_probability DROP NOT NULL;
ALTER TABLE public.prediction_result ALTER COLUMN cost_overrun_probability DROP NOT NULL;

COMMIT;
