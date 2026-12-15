-- C2 tenant isolation and one-time invitation tokens.
-- tenant_id is INTEGER in the current Neon schema (not UUID).

ALTER TABLE tenants ADD COLUMN IF NOT EXISTS slug VARCHAR(180);
UPDATE tenants
SET slug = CONCAT(
  COALESCE(NULLIF(TRIM(BOTH '-' FROM REGEXP_REPLACE(LOWER(name), '[^a-z0-9]+', '-', 'g')), ''), 'workspace'),
  '-', id
)
WHERE slug IS NULL OR slug = '';
CREATE UNIQUE INDEX IF NOT EXISTS tenants_slug_unique ON tenants (slug);

ALTER TABLE tenant_invites ADD COLUMN IF NOT EXISTS token_hash CHAR(64);
ALTER TABLE tenant_invites ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE tenant_invites ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ;
ALTER TABLE tenant_invites ADD COLUMN IF NOT EXISTS invited_by INTEGER;
CREATE UNIQUE INDEX IF NOT EXISTS tenant_invites_token_hash_unique
  ON tenant_invites (token_hash);
CREATE INDEX IF NOT EXISTS tenant_invites_tenant_email_status_idx
  ON tenant_invites (tenant_id, LOWER(email), status);

-- tenants uses its primary key as tenant id rather than a tenant_id column.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_scope_current ON tenants;
CREATE POLICY tenant_scope_current ON tenants FOR ALL
  USING (id = NULLIF(current_setting('app.tenant_id', true), '')::integer)
  WITH CHECK (id = NULLIF(current_setting('app.tenant_id', true), '')::integer);
DROP POLICY IF EXISTS tenant_auth_lookup_select ON tenants;
CREATE POLICY tenant_auth_lookup_select ON tenants FOR SELECT
  USING (current_setting('app.auth_lookup', true) = 'true');
DROP POLICY IF EXISTS tenant_bootstrap_insert ON tenants;
CREATE POLICY tenant_bootstrap_insert ON tenants FOR INSERT
  WITH CHECK (current_setting('app.tenant_create', true) = 'true');
DROP POLICY IF EXISTS tenant_bootstrap_select ON tenants;
CREATE POLICY tenant_bootstrap_select ON tenants FOR SELECT
  USING (current_setting('app.tenant_create', true) = 'true');


-- Tenant and parent-key indexes keep the forced-RLS predicates and scoped joins efficient.
CREATE INDEX IF NOT EXISTS allocations_tenant_id_idx ON allocations (tenant_id);
CREATE INDEX IF NOT EXISTS budget_change_requests_tenant_id_idx ON budget_change_requests (tenant_id);
CREATE INDEX IF NOT EXISTS capacity_alert_resolutions_tenant_id_idx ON capacity_alert_resolutions (tenant_id);
CREATE INDEX IF NOT EXISTS demand_request_history_tenant_id_idx ON demand_request_history (tenant_id);
CREATE INDEX IF NOT EXISTS demand_requests_tenant_id_idx ON demand_requests (tenant_id);
CREATE INDEX IF NOT EXISTS employees_tenant_id_idx ON employees (tenant_id);
CREATE INDEX IF NOT EXISTS generated_reports_tenant_id_idx ON generated_reports (tenant_id);
CREATE INDEX IF NOT EXISTS holidays_tenant_id_idx ON holidays (tenant_id);
CREATE INDEX IF NOT EXISTS leaves_tenant_id_idx ON leaves (tenant_id);
CREATE INDEX IF NOT EXISTS notifications_tenant_id_idx ON notifications (tenant_id);
CREATE INDEX IF NOT EXISTS overload_rules_tenant_id_idx ON overload_rules (tenant_id);
CREATE INDEX IF NOT EXISTS project_managers_tenant_id_idx ON project_managers (tenant_id);
CREATE INDEX IF NOT EXISTS projects_tenant_id_idx ON projects (tenant_id);
CREATE INDEX IF NOT EXISTS tenant_invites_tenant_id_idx ON tenant_invites (tenant_id);
CREATE INDEX IF NOT EXISTS tenant_settings_tenant_id_idx ON tenant_settings (tenant_id);
CREATE INDEX IF NOT EXISTS users_tenant_id_idx ON users (tenant_id);
CREATE INDEX IF NOT EXISTS weekly_time_entries_tenant_id_idx ON weekly_time_entries (tenant_id);
CREATE INDEX IF NOT EXISTS what_if_scenarios_tenant_id_idx ON what_if_scenarios (tenant_id);
CREATE INDEX IF NOT EXISTS audit_events_tenant_id_idx ON audit_events (tenant_id);
CREATE INDEX IF NOT EXISTS employee_skills_employee_id_idx ON employee_skills (employee_id);
CREATE INDEX IF NOT EXISTS team_requirements_project_id_idx ON team_requirements (project_id);
CREATE INDEX IF NOT EXISTS team_assignments_requirement_id_idx ON team_assignments (requirement_id);
CREATE INDEX IF NOT EXISTS team_assignments_employee_id_idx ON team_assignments (employee_id);
CREATE INDEX IF NOT EXISTS requirement_skills_requirement_id_idx ON requirement_skills (requirement_id);
CREATE INDEX IF NOT EXISTS auth_sessions_user_id_idx ON auth_sessions (user_id);
CREATE INDEX IF NOT EXISTS password_reset_tokens_user_id_idx ON password_reset_tokens (user_id);

-- Tables with a direct tenant_id column. A missing context is fail-closed.
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'allocations', 'budget_change_requests', 'capacity_alert_resolutions',
    'demand_request_history', 'demand_requests', 'employees', 'generated_reports',
    'holidays', 'leaves', 'notifications', 'overload_rules', 'project_managers',
    'projects', 'tenant_invites', 'tenant_settings', 'users', 'weekly_time_entries',
    'what_if_scenarios', 'audit_events'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_scope_current ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_scope_current ON public.%I FOR ALL USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::integer) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')::integer)',
      tbl
    );
  END LOOP;
END $$;

-- Auth lookup is intentionally SELECT-only and is only used by server-side login,
-- password-reset, and invite-token lookup handlers. It is never enabled for writes.
DROP POLICY IF EXISTS tenant_auth_lookup_select ON users;
CREATE POLICY tenant_auth_lookup_select ON users FOR SELECT
  USING (current_setting('app.auth_lookup', true) = 'true');
DROP POLICY IF EXISTS tenant_auth_lookup_select ON tenant_invites;
CREATE POLICY tenant_auth_lookup_select ON tenant_invites FOR SELECT
  USING (current_setting('app.auth_lookup', true) = 'true');

-- Workspace creation is a narrowly-scoped server flow. The handler sets this
-- transaction-local flag before inserting the tenant, then sets app.tenant_id
-- before inserting its first Admin account.
DROP POLICY IF EXISTS tenant_bootstrap_insert ON users;
CREATE POLICY tenant_bootstrap_insert ON users FOR INSERT
  WITH CHECK (current_setting('app.tenant_create', true) = 'true'
    AND tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer);

-- Tables without a direct tenant_id inherit access from their tenant-owned parent.
DO $$
BEGIN
  ALTER TABLE employee_skills ENABLE ROW LEVEL SECURITY;
  ALTER TABLE employee_skills FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS employee_skills_tenant_scope ON employee_skills;
  CREATE POLICY employee_skills_tenant_scope ON employee_skills FOR ALL
    USING (EXISTS (SELECT 1 FROM employees e WHERE e.id = employee_skills.employee_id))
    WITH CHECK (EXISTS (SELECT 1 FROM employees e WHERE e.id = employee_skills.employee_id));

  ALTER TABLE team_requirements ENABLE ROW LEVEL SECURITY;
  ALTER TABLE team_requirements FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS team_requirements_tenant_scope ON team_requirements;
  CREATE POLICY team_requirements_tenant_scope ON team_requirements FOR ALL
    USING (EXISTS (SELECT 1 FROM projects p WHERE p.id = team_requirements.project_id))
    WITH CHECK (EXISTS (SELECT 1 FROM projects p WHERE p.id = team_requirements.project_id));

  ALTER TABLE team_assignments ENABLE ROW LEVEL SECURITY;
  ALTER TABLE team_assignments FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS team_assignments_tenant_scope ON team_assignments;
  CREATE POLICY team_assignments_tenant_scope ON team_assignments FOR ALL
    USING (
      EXISTS (SELECT 1 FROM team_requirements tr WHERE tr.id = team_assignments.requirement_id)
      AND (team_assignments.employee_id IS NULL OR EXISTS (SELECT 1 FROM employees e WHERE e.id = team_assignments.employee_id))
    )
    WITH CHECK (
      EXISTS (SELECT 1 FROM team_requirements tr WHERE tr.id = team_assignments.requirement_id)
      AND (team_assignments.employee_id IS NULL OR EXISTS (SELECT 1 FROM employees e WHERE e.id = team_assignments.employee_id))
    );

  ALTER TABLE requirement_skills ENABLE ROW LEVEL SECURITY;
  ALTER TABLE requirement_skills FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS requirement_skills_tenant_scope ON requirement_skills;
  CREATE POLICY requirement_skills_tenant_scope ON requirement_skills FOR ALL
    USING (EXISTS (SELECT 1 FROM team_requirements tr WHERE tr.id = requirement_skills.requirement_id))
    WITH CHECK (EXISTS (SELECT 1 FROM team_requirements tr WHERE tr.id = requirement_skills.requirement_id));

  ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE auth_sessions FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS auth_sessions_tenant_scope ON auth_sessions;
  CREATE POLICY auth_sessions_tenant_scope ON auth_sessions FOR ALL
    USING (EXISTS (SELECT 1 FROM users u WHERE u.id = auth_sessions.user_id))
    WITH CHECK (EXISTS (SELECT 1 FROM users u WHERE u.id = auth_sessions.user_id));

  ALTER TABLE password_reset_tokens ENABLE ROW LEVEL SECURITY;
  ALTER TABLE password_reset_tokens FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS password_reset_tokens_tenant_scope ON password_reset_tokens;
  CREATE POLICY password_reset_tokens_tenant_scope ON password_reset_tokens FOR ALL
    USING (EXISTS (SELECT 1 FROM users u WHERE u.id = password_reset_tokens.user_id))
    WITH CHECK (EXISTS (SELECT 1 FROM users u WHERE u.id = password_reset_tokens.user_id));
END $$;

-- Skills and auth_rate_limits are deliberately global reference/system tables.
COMMENT ON TABLE users IS 'Tenant rows are protected by forced RLS; unauthenticated account lookup is restricted to server-side auth_lookup SELECT context.';
COMMENT ON TABLE tenants IS 'Forced RLS; tenant creation is transaction-gated with app.tenant_create.';

-- The preceding audit-events migration installs UPDATE/DELETE blocking triggers.
-- Prevent the runtime role from truncating the append-only table as well.
REVOKE TRUNCATE ON public.audit_events FROM PUBLIC;
