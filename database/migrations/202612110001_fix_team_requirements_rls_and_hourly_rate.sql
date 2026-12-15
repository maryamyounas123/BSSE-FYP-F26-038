-- Fix: remove duplicate RESTRICTIVE RLS policy on team_requirements that
-- conflicts with the existing PERMISSIVE policy and can cause unexpected
-- row filtering when both apply simultaneously.
--
-- Also: add hourly_rate column to employees if missing (safe no-op if present).
--
-- Run as neondb_owner in the Neon SQL editor.

BEGIN;

-- 1. Remove the extra RESTRICTIVE policy (keep only the PERMISSIVE one which
--    already enforces tenant_id isolation correctly).
DROP POLICY IF EXISTS team_requirements_tenant_id_scope ON public.team_requirements;

-- 2. Ensure the PERMISSIVE policy exists (idempotent).
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename   = 'team_requirements'
      AND policyname  = 'team_requirements_tenant_scope'
  ) THEN
    EXECUTE $policy$
      CREATE POLICY team_requirements_tenant_scope
        ON public.team_requirements
        FOR ALL
        USING (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::INTEGER
          AND EXISTS (
            SELECT 1 FROM public.projects p
            WHERE p.id = team_requirements.project_id
              AND p.tenant_id = team_requirements.tenant_id
          )
        )
        WITH CHECK (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::INTEGER
          AND EXISTS (
            SELECT 1 FROM public.projects p
            WHERE p.id = team_requirements.project_id
              AND p.tenant_id = team_requirements.tenant_id
          )
        )
    $policy$;
  END IF;
END
$$;

-- 3. Ensure hourly_rate exists on employees (already present in baseline but
--    guard against schema drift on older branches).
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS hourly_rate NUMERIC(10,2) DEFAULT 0 NOT NULL;

COMMIT;
