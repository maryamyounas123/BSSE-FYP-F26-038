-- Run once on your Postgres database.
-- NOTE: tenant_id type must match tenants.id (INTEGER here; use UUID if your tenants.id is uuid).

CREATE TABLE IF NOT EXISTS tenant_settings (
  tenant_id            INTEGER PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  company_size         TEXT,
  country              TEXT,
  team_size            INTEGER,
  location             TEXT,
  currency             TEXT,
  work_week            TEXT,
  hours_per_day        NUMERIC(4,1),
  timezone             TEXT,
  capacity_threshold   TEXT,
  onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tenant_invites (
  id         SERIAL PRIMARY KEY,
  tenant_id  INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  email      TEXT NOT NULL,
  role       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'Pending',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tenant_invites_unique_email ON tenant_invites (tenant_id, LOWER(email));
