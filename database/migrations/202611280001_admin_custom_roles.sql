-- Tenant-scoped custom workspace roles. Custom roles are account-only roles;
-- employee-profile requirements remain limited to the built-in staff roles.
BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_custom_roles (
  id BIGSERIAL PRIMARY KEY,
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 60),
  description TEXT NOT NULL DEFAULT '',
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, name)
);

CREATE UNIQUE INDEX IF NOT EXISTS workspace_custom_roles_tenant_name_ci_uq
  ON public.workspace_custom_roles (tenant_id, LOWER(name));

-- Existing permission table only allowed the original six configurable roles.
ALTER TABLE public.workspace_role_permissions
  DROP CONSTRAINT IF EXISTS workspace_role_permissions_role_check;
ALTER TABLE public.workspace_role_permissions
  ADD CONSTRAINT workspace_role_permissions_role_check
  CHECK (role <> 'Admin' AND length(role) BETWEEN 2 AND 60);

ALTER TABLE public.workspace_custom_roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_custom_roles FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'workspace_custom_roles'
      AND policyname = 'workspace_custom_roles_tenant_isolation'
  ) THEN
    CREATE POLICY workspace_custom_roles_tenant_isolation
      ON public.workspace_custom_roles
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::BIGINT)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::BIGINT);
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_custom_roles TO portfolioiq_app;
GRANT USAGE, SELECT ON SEQUENCE public.workspace_custom_roles_id_seq TO portfolioiq_app;
COMMIT;
