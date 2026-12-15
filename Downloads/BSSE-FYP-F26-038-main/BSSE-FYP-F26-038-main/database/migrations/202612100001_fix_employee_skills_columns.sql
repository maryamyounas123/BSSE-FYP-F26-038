-- Fix: Add missing columns to employee_skills that the GET /api/employees query requires.
-- Root cause: migrations 202612080001 and 202612090001 were never applied to the live DB
-- because portfolioiq_app lacks DDL privileges. Run this as neondb_owner (database owner)
-- via the Neon SQL editor or psql with the owner connection string.
--
-- Safe to run multiple times (ADD COLUMN IF NOT EXISTS, DROP CONSTRAINT IF EXISTS).

BEGIN;

ALTER TABLE public.employee_skills
  ADD COLUMN IF NOT EXISTS years_experience NUMERIC NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS certified        BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS projects_done    INTEGER NOT NULL DEFAULT 0;

ALTER TABLE public.employee_skills
  DROP CONSTRAINT IF EXISTS employee_skills_years_experience_nonneg;
ALTER TABLE public.employee_skills
  ADD CONSTRAINT employee_skills_years_experience_nonneg
    CHECK (years_experience >= 0);

ALTER TABLE public.employee_skills
  DROP CONSTRAINT IF EXISTS employee_skills_projects_done_nonneg;
ALTER TABLE public.employee_skills
  ADD CONSTRAINT employee_skills_projects_done_nonneg
    CHECK (projects_done >= 0);

-- Ensure performance_rating column exists on employees (may already be present)
ALTER TABLE public.employees
  ADD COLUMN IF NOT EXISTS performance_rating NUMERIC(2,1);

ALTER TABLE public.employees
  DROP CONSTRAINT IF EXISTS employees_performance_rating_range;
ALTER TABLE public.employees
  ADD CONSTRAINT employees_performance_rating_range
    CHECK (
      performance_rating IS NULL
      OR performance_rating BETWEEN 1.0 AND 5.0
    );

-- Re-grant table privileges to the app user in case new columns aren't covered
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.employee_skills TO portfolioiq_app;

COMMIT;
