-- Reconcile employee scoring fields and team requirement tenant ownership.
-- Apply as the database owner. The data backfill is intentionally limited to tenant 2.

BEGIN;

ALTER TABLE public.employee_skills
  ADD COLUMN IF NOT EXISTS years_experience NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS certified BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS projects_done INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.employee_skills
  DROP CONSTRAINT IF EXISTS employee_skills_years_experience_nonneg,
  ADD CONSTRAINT employee_skills_years_experience_nonneg
    CHECK (years_experience >= 0),
  DROP CONSTRAINT IF EXISTS employee_skills_projects_done_nonneg,
  ADD CONSTRAINT employee_skills_projects_done_nonneg
    CHECK (projects_done >= 0);

ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS performance_rating NUMERIC(2,1);

ALTER TABLE public.employees
  DROP CONSTRAINT IF EXISTS employees_performance_rating_range,
  ADD CONSTRAINT employees_performance_rating_range
    CHECK (
      performance_rating IS NULL
      OR performance_rating BETWEEN 1.0 AND 5.0
    );

ALTER TABLE public.team_requirements
  ADD COLUMN IF NOT EXISTS tenant_id INTEGER;

UPDATE public.team_requirements tr
SET tenant_id = p.tenant_id
FROM public.projects p
WHERE tr.project_id = p.id
  AND tr.tenant_id IS NULL
  AND p.tenant_id = 2;

DO $$
BEGIN
  IF NOT (
    has_table_privilege('portfolioiq_app', 'public.employees', 'SELECT')
    AND has_table_privilege('portfolioiq_app', 'public.employees', 'INSERT')
    AND has_table_privilege('portfolioiq_app', 'public.employees', 'UPDATE')
    AND has_table_privilege('portfolioiq_app', 'public.employees', 'DELETE')
    AND has_table_privilege('portfolioiq_app', 'public.employee_skills', 'SELECT')
    AND has_table_privilege('portfolioiq_app', 'public.employee_skills', 'INSERT')
    AND has_table_privilege('portfolioiq_app', 'public.employee_skills', 'UPDATE')
    AND has_table_privilege('portfolioiq_app', 'public.employee_skills', 'DELETE')
    AND has_table_privilege('portfolioiq_app', 'public.team_requirements', 'SELECT')
    AND has_table_privilege('portfolioiq_app', 'public.team_requirements', 'INSERT')
    AND has_table_privilege('portfolioiq_app', 'public.team_requirements', 'UPDATE')
    AND has_table_privilege('portfolioiq_app', 'public.team_requirements', 'DELETE')
  ) THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.employees, public.employee_skills, public.team_requirements TO portfolioiq_app';
  END IF;

  IF to_regclass('public.employees_id_seq') IS NOT NULL
     AND (
       NOT has_sequence_privilege('portfolioiq_app', 'public.employees_id_seq', 'USAGE')
       OR NOT has_sequence_privilege('portfolioiq_app', 'public.employees_id_seq', 'SELECT')
     ) THEN
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.employees_id_seq TO portfolioiq_app';
  END IF;

  IF to_regclass('public.team_requirements_id_seq') IS NOT NULL
     AND (
       NOT has_sequence_privilege('portfolioiq_app', 'public.team_requirements_id_seq', 'USAGE')
       OR NOT has_sequence_privilege('portfolioiq_app', 'public.team_requirements_id_seq', 'SELECT')
     ) THEN
    EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE public.team_requirements_id_seq TO portfolioiq_app';
  END IF;

  -- Do not enforce a table-wide constraint or policy while any tenant's rows
  -- still need a separately authorized backfill.
  IF NOT EXISTS (
    SELECT 1
    FROM public.team_requirements tr
    LEFT JOIN public.projects p ON p.id = tr.project_id
    WHERE tr.tenant_id IS NULL
       OR p.id IS NULL
       OR tr.tenant_id <> p.tenant_id
  ) THEN
    EXECUTE 'ALTER TABLE public.team_requirements ALTER COLUMN tenant_id SET NOT NULL';

    EXECUTE 'CREATE INDEX IF NOT EXISTS team_requirements_tenant_id_idx ON public.team_requirements (tenant_id)';

    EXECUTE 'ALTER TABLE public.team_requirements ENABLE ROW LEVEL SECURITY';
    EXECUTE 'ALTER TABLE public.team_requirements FORCE ROW LEVEL SECURITY';

    IF NOT EXISTS (
      SELECT 1
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'team_requirements'
        AND policyname = 'team_requirements_tenant_id_scope'
    ) THEN
      EXECUTE $policy$
        CREATE POLICY team_requirements_tenant_id_scope
        ON public.team_requirements
        AS RESTRICTIVE
        FOR ALL
        USING (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::INTEGER
          AND EXISTS (
            SELECT 1
            FROM public.projects p
            WHERE p.id = team_requirements.project_id
              AND p.tenant_id = team_requirements.tenant_id
          )
        )
        WITH CHECK (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::INTEGER
          AND EXISTS (
            SELECT 1
            FROM public.projects p
            WHERE p.id = team_requirements.project_id
              AND p.tenant_id = team_requirements.tenant_id
          )
        )
      $policy$;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = 'team_requirements'
        AND permissive = 'PERMISSIVE'
    ) THEN
      EXECUTE $policy$
        CREATE POLICY team_requirements_tenant_scope
        ON public.team_requirements
        FOR ALL
        USING (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::INTEGER
          AND EXISTS (
            SELECT 1
            FROM public.projects p
            WHERE p.id = team_requirements.project_id
              AND p.tenant_id = team_requirements.tenant_id
          )
        )
        WITH CHECK (
          tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::INTEGER
          AND EXISTS (
            SELECT 1
            FROM public.projects p
            WHERE p.id = team_requirements.project_id
              AND p.tenant_id = team_requirements.tenant_id
          )
        )
      $policy$;
    END IF;
  END IF;
END
$$;

COMMIT;
