CREATE TABLE IF NOT EXISTS what_if_scenarios (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  title VARCHAR(180) NOT NULL,
  inputs JSONB NOT NULL,
  results JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS what_if_scenarios_tenant_created_idx
  ON what_if_scenarios (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS overload_rules (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL UNIQUE REFERENCES tenants(id) ON DELETE CASCADE,
  warning_threshold NUMERIC(5, 2) NOT NULL DEFAULT 90
    CHECK (warning_threshold > 0 AND warning_threshold <= 300),
  critical_threshold NUMERIC(5, 2) NOT NULL DEFAULT 100
    CHECK (critical_threshold > 0 AND critical_threshold <= 300),
  consecutive_weeks INTEGER NOT NULL DEFAULT 1
    CHECK (consecutive_weeks BETWEEN 1 AND 12),
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by INTEGER NOT NULL REFERENCES users(id),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT overload_rules_threshold_order CHECK (critical_threshold >= warning_threshold)
);
