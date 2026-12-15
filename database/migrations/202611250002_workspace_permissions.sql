-- C2: tenant-owned role and individual-user permission overrides.
-- Code defaults remain the fallback when no override row exists.
BEGIN;

CREATE TABLE IF NOT EXISTS public.workspace_role_permissions (
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN (
    'Portfolio Manager', 'Project Manager', 'Team Member',
    'HR & Operations Manager', 'Finance Manager', 'QA Engineer'
  )),
  permission_key TEXT NOT NULL CHECK (length(permission_key) BETWEEN 1 AND 100),
  allowed BOOLEAN NOT NULL,
  updated_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, role, permission_key)
);

CREATE TABLE IF NOT EXISTS public.workspace_user_permissions (
  tenant_id BIGINT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  user_id BIGINT NOT NULL,
  permission_key TEXT NOT NULL CHECK (length(permission_key) BETWEEN 1 AND 100),
  effect TEXT NOT NULL CHECK (effect IN ('allow', 'deny')),
  updated_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, user_id, permission_key)
);

CREATE INDEX IF NOT EXISTS workspace_role_permissions_tenant_role_idx
  ON public.workspace_role_permissions (tenant_id, role);
CREATE INDEX IF NOT EXISTS workspace_user_permissions_tenant_user_idx
  ON public.workspace_user_permissions (tenant_id, user_id);

ALTER TABLE public.workspace_role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_role_permissions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_user_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.workspace_user_permissions FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'workspace_role_permissions' AND policyname = 'workspace_role_permissions_tenant_isolation') THEN
    CREATE POLICY workspace_role_permissions_tenant_isolation
      ON public.workspace_role_permissions
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::BIGINT)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::BIGINT);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'workspace_user_permissions' AND policyname = 'workspace_user_permissions_tenant_isolation') THEN
    CREATE POLICY workspace_user_permissions_tenant_isolation
      ON public.workspace_user_permissions
      USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::BIGINT)
      WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::BIGINT);
  END IF;
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_role_permissions TO portfolioiq_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.workspace_user_permissions TO portfolioiq_app;

COMMIT;
