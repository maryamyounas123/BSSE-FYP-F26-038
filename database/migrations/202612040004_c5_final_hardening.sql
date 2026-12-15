-- 202612040004_c5_final_hardening.sql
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
