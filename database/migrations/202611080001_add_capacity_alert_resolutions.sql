CREATE TABLE IF NOT EXISTS capacity_alert_resolutions (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  week_start DATE NOT NULL,
  fingerprint VARCHAR(255) NOT NULL,
  resolved_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  resolved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT capacity_alert_resolutions_tenant_fingerprint_unique
    UNIQUE (tenant_id, fingerprint)
);

CREATE INDEX IF NOT EXISTS capacity_alert_resolutions_tenant_week_idx
  ON capacity_alert_resolutions (tenant_id, week_start);
