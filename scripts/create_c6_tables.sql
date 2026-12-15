CREATE TABLE IF NOT EXISTS import_runs (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  source_type VARCHAR(24) NOT NULL,
  dataset VARCHAR(32) NOT NULL,
  mode VARCHAR(16) NOT NULL,
  file_name VARCHAR(255),
  status VARCHAR(24) NOT NULL DEFAULT 'completed',
  total_rows INT NOT NULL DEFAULT 0,
  inserted_count INT NOT NULL DEFAULT 0,
  updated_count INT NOT NULL DEFAULT 0,
  failed_count INT NOT NULL DEFAULT 0,
  errors_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  summary_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by INT REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_import_runs_tenant_created ON import_runs(tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS jira_connections (
  tenant_id INT PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  base_url VARCHAR(512) NOT NULL,
  user_email VARCHAR(254) NOT NULL,
  api_token TEXT NOT NULL,
  project_keys TEXT NOT NULL DEFAULT '',
  default_weekly_hours NUMERIC(5, 2) NOT NULL DEFAULT 16,
  last_tested_at TIMESTAMPTZ,
  last_synced_at TIMESTAMPTZ,
  updated_by INT REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE import_runs FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS import_runs_tenant_isolation ON import_runs;
CREATE POLICY import_runs_tenant_isolation ON import_runs
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int);

ALTER TABLE jira_connections ENABLE ROW LEVEL SECURITY;
ALTER TABLE jira_connections FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS jira_connections_tenant_isolation ON jira_connections;
CREATE POLICY jira_connections_tenant_isolation ON jira_connections
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int);
