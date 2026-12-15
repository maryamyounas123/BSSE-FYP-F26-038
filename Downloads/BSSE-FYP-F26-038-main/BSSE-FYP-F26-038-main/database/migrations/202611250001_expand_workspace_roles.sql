-- C2: expand workspace roles while keeping employee-profile linkage consistent.
-- Team Member, HR & Operations Manager, Finance Manager and QA Engineer
-- are staff roles with their own capacity, time and leave records.
ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_team_member_requires_employee;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_employee_roles_require_profile'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_employee_roles_require_profile
      CHECK (
        role NOT IN ('Team Member', 'HR & Operations Manager', 'Finance Manager', 'QA Engineer')
        OR employee_id IS NOT NULL
      );
  END IF;
END
$$;
