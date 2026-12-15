BEGIN;

CREATE TABLE IF NOT EXISTS public.project_health_snapshot (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES public.projects(id) ON DELETE CASCADE,
  snapshot_date DATE NOT NULL DEFAULT CURRENT_DATE,
  health_status VARCHAR(16) NOT NULL CHECK (health_status IN ('green', 'amber', 'red')),
  composite_score NUMERIC(5,2) NOT NULL CHECK (composite_score >= 0 AND composite_score <= 100),
  capacity_score NUMERIC(5,2) NOT NULL CHECK (capacity_score >= 0 AND capacity_score <= 100),
  cost_score NUMERIC(5,2) NOT NULL CHECK (cost_score >= 0 AND cost_score <= 100),
  risk_score NUMERIC(5,2) NOT NULL CHECK (risk_score >= 0 AND risk_score <= 100),
  cost_variance_pct NUMERIC(6,2) NOT NULL DEFAULT 0,
  summary_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, project_id, snapshot_date)
);

CREATE INDEX IF NOT EXISTS idx_project_health_snapshot_tenant_date
  ON public.project_health_snapshot (tenant_id, snapshot_date DESC);

CREATE INDEX IF NOT EXISTS idx_project_health_snapshot_project
  ON public.project_health_snapshot (project_id, snapshot_date DESC);

ALTER TABLE public.project_health_snapshot ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.project_health_snapshot FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS tenant_isolation_project_health_snapshot ON public.project_health_snapshot;
CREATE POLICY tenant_isolation_project_health_snapshot
  ON public.project_health_snapshot
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.project_health_snapshot TO portfolioiq_app;
GRANT USAGE, SELECT ON SEQUENCE public.project_health_snapshot_id_seq TO portfolioiq_app;

COMMIT;