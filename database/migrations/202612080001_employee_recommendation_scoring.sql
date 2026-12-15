-- Add optional employee and per-skill attributes for explainable recommendations.
-- Idempotent; safe to run in the Neon SQL editor.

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

COMMIT;
