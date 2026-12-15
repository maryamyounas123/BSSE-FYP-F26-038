BEGIN;

-- Skills is a shared/global reference table.
-- Remove the tenant-specific policy added by the audit-remediation migration.
DROP POLICY IF EXISTS tenant_isolation_skills ON public.skills;
ALTER TABLE public.skills NO FORCE ROW LEVEL SECURITY;
ALTER TABLE public.skills DISABLE ROW LEVEL SECURITY;

-- Parent keys required for tenant-matching foreign keys.
CREATE UNIQUE INDEX IF NOT EXISTS team_requirements_tenant_id_id_uidx
    ON public.team_requirements (tenant_id, id);

CREATE UNIQUE INDEX IF NOT EXISTS recommendation_request_tenant_id_id_uidx
    ON public.recommendation_request (tenant_id, id);

-- A recommendation request must reference a requirement in the same tenant.
ALTER TABLE public.recommendation_request
    DROP CONSTRAINT IF EXISTS recommendation_request_requirement_id_fkey;

ALTER TABLE public.recommendation_request
    ADD CONSTRAINT recommendation_request_requirement_tenant_fkey
    FOREIGN KEY (tenant_id, requirement_id)
    REFERENCES public.team_requirements (tenant_id, id)
    ON DELETE CASCADE;

-- Recommendation skills must belong to a request in the same tenant.
ALTER TABLE public.recommendation_skill
    DROP CONSTRAINT IF EXISTS recommendation_skill_request_id_fkey;

ALTER TABLE public.recommendation_skill
    ADD CONSTRAINT recommendation_skill_request_tenant_fkey
    FOREIGN KEY (tenant_id, request_id)
    REFERENCES public.recommendation_request (tenant_id, id)
    ON DELETE CASCADE;

-- Recommendation results must belong to a request in the same tenant.
ALTER TABLE public.recommendation_result
    DROP CONSTRAINT IF EXISTS recommendation_result_request_id_fkey;

ALTER TABLE public.recommendation_result
    ADD CONSTRAINT recommendation_result_request_tenant_fkey
    FOREIGN KEY (tenant_id, request_id)
    REFERENCES public.recommendation_request (tenant_id, id)
    ON DELETE CASCADE;

-- A staffing decision may have no request, but if it has one,
-- that request must belong to the same tenant.
ALTER TABLE public.staffing_decision
    DROP CONSTRAINT IF EXISTS staffing_decision_request_id_fkey;

ALTER TABLE public.staffing_decision
    ADD CONSTRAINT staffing_decision_request_tenant_fkey
    FOREIGN KEY (tenant_id, request_id)
    REFERENCES public.recommendation_request (tenant_id, id)
    ON DELETE SET NULL (request_id);

COMMIT;