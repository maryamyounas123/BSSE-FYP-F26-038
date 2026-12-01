
-- Staffing optimizer: hourly rate, numeric skill levels (1-5), and the
-- recommendation_* / staffing_decision tables. Idempotent. Run as DB owner.

BEGIN;

-- 1) Hourly rate on employees
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS hourly_rate NUMERIC(10,2) NOT NULL DEFAULT 0;

ALTER TABLE public.employees
  DROP CONSTRAINT IF EXISTS employees_hourly_rate_nonneg;

ALTER TABLE public.employees
  ADD CONSTRAINT employees_hourly_rate_nonneg CHECK (hourly_rate >= 0);

-- Placeholder rates for rows that still have 0 (PKR / hour).
-- REPLACE WITH REAL RATES.
UPDATE public.employees
SET hourly_rate = CASE
    WHEN role ILIKE '%junior%' OR role ILIKE '%intern%' THEN 800
    WHEN role ILIKE '%senior%' OR role ILIKE '%lead%' THEN 3000
    WHEN role ILIKE '%manager%' OR role ILIKE '%architect%' THEN 4000
    ELSE 1500
END
WHERE hourly_rate = 0;

-- 2) Numeric skill level 1..5.
-- Keep the existing text level for the current UI.
ALTER TABLE public.employee_skills
  ADD COLUMN IF NOT EXISTS level_num SMALLINT;

UPDATE public.employee_skills
SET level_num = CASE LOWER(TRIM(COALESCE(level, '')))
    WHEN 'junior' THEN 1
    WHEN 'working' THEN 2
    WHEN 'mid' THEN 3
    WHEN 'intermediate' THEN 3
    WHEN 'senior' THEN 4
    WHEN 'advanced' THEN 5
    WHEN '1' THEN 1
    WHEN '2' THEN 2
    WHEN '3' THEN 3
    WHEN '4' THEN 4
    WHEN '5' THEN 5
    ELSE NULL
END
WHERE level_num IS NULL;

ALTER TABLE public.employee_skills
  DROP CONSTRAINT IF EXISTS employee_skills_level_num_range;

ALTER TABLE public.employee_skills
  ADD CONSTRAINT employee_skills_level_num_range
  CHECK (level_num IS NULL OR level_num BETWEEN 1 AND 5);

-- 3) recommendation_request
CREATE TABLE IF NOT EXISTS public.recommendation_request (
    id BIGSERIAL PRIMARY KEY,
    tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    requirement_id INTEGER NOT NULL UNIQUE
        REFERENCES public.team_requirements(id) ON DELETE CASCADE,
    budget_cap NUMERIC(14,2)
        CHECK (budget_cap IS NULL OR budget_cap >= 0),
    min_level SMALLINT NOT NULL DEFAULT 1
        CHECK (min_level BETWEEN 1 AND 5),
    must_include INTEGER[] NOT NULL DEFAULT '{}',
    avoid INTEGER[] NOT NULL DEFAULT '{}',
    hours_per_week NUMERIC(5,2)
        CHECK (hours_per_week IS NULL OR hours_per_week > 0),
    created_by INTEGER,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (NOT (must_include && avoid))
);

-- 4) recommendation_skill
CREATE TABLE IF NOT EXISTS public.recommendation_skill (
    id BIGSERIAL PRIMARY KEY,
    tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    request_id BIGINT NOT NULL
        REFERENCES public.recommendation_request(id) ON DELETE CASCADE,
    skill_id INTEGER NOT NULL REFERENCES public.skills(id),
    required_level_num SMALLINT NOT NULL
        CHECK (required_level_num BETWEEN 1 AND 5),
    UNIQUE (request_id, skill_id)
);

-- 5) recommendation_result
CREATE TABLE IF NOT EXISTS public.recommendation_result (
    id BIGSERIAL PRIMARY KEY,
    tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    request_id BIGINT NOT NULL
        REFERENCES public.recommendation_request(id) ON DELETE CASCADE,
    rank INTEGER NOT NULL CHECK (rank >= 1),
    status TEXT NOT NULL
        CHECK (status IN ('feasible', 'nearest_infeasible', 'fallback')),
    score INTEGER,
    cost NUMERIC(14,2),
    coverage JSONB NOT NULL DEFAULT '[]',
    explanation JSONB NOT NULL DEFAULT '[]',
    member_ids INTEGER[] NOT NULL DEFAULT '{}',
    solver TEXT NOT NULL DEFAULT 'cp-sat',
    solve_ms NUMERIC(10,1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (request_id, rank)
);

-- 6) staffing_decision
CREATE TABLE IF NOT EXISTS public.staffing_decision (
    id BIGSERIAL PRIMARY KEY,
    tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
    request_id BIGINT
        REFERENCES public.recommendation_request(id) ON DELETE SET NULL,
    case_label TEXT,
    decided_by TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'pm_benchmark'
        CHECK (source IN ('pm_benchmark', 'app_assign')),
    chosen_member_ids INTEGER[] NOT NULL DEFAULT '{}',
    chosen_cost NUMERIC(14,2),
    rationale TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS recommendation_result_request_idx
    ON public.recommendation_result (request_id);

CREATE INDEX IF NOT EXISTS staffing_decision_case_idx
    ON public.staffing_decision (tenant_id, case_label);

-- 7) Row level security + grants
DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'recommendation_request',
        'recommendation_skill',
        'recommendation_result',
        'staffing_decision'
    ]
    LOOP
        EXECUTE format(
            'ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t
        );

        EXECUTE format(
            'ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t
        );

        IF NOT EXISTS (
            SELECT 1
            FROM pg_policies
            WHERE schemaname = 'public'
              AND tablename = t
              AND policyname = t || '_tenant_isolation'
        ) THEN
            EXECUTE format(
                'CREATE POLICY %I ON public.%I
                 USING (
                    tenant_id =
                    NULLIF(current_setting(''app.tenant_id'', true), '''')::INTEGER
                 )
                 WITH CHECK (
                    tenant_id =
                    NULLIF(current_setting(''app.tenant_id'', true), '''')::INTEGER
                 )',
                t || '_tenant_isolation',
                t
            );
        END IF;

        EXECUTE format(
            'GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO portfolioiq_app',
            t
        );

        EXECUTE format(
            'GRANT USAGE, SELECT ON SEQUENCE public.%I TO portfolioiq_app',
            t || '_id_seq'
        );
    END LOOP;
END $$;

COMMIT;

