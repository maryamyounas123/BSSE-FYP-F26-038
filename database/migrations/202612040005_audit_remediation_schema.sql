-- 202612040005_audit_remediation_schema.sql
ALTER TABLE IF EXISTS import_row_error DROP CONSTRAINT IF EXISTS import_row_error_import_run_id_fkey;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'import_row_error')
     AND EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'import_runs') THEN
    ALTER TABLE import_row_error
      ADD CONSTRAINT import_row_error_import_run_id_fkey
      FOREIGN KEY (import_run_id) REFERENCES import_runs(id) ON DELETE CASCADE NOT VALID;
  END IF;
END $$;

ALTER TABLE IF EXISTS skills ADD COLUMN IF NOT EXISTS tenant_id INTEGER REFERENCES tenants(id) ON DELETE CASCADE;
UPDATE skills s
SET tenant_id = sub.tenant_id
FROM (
  SELECT DISTINCT es.skill_id, e.tenant_id
  FROM employee_skills es
  JOIN employees e ON e.id = es.employee_id
) sub
WHERE s.id = sub.skill_id AND s.tenant_id IS NULL;

ALTER TABLE IF EXISTS skills ENABLE ROW LEVEL SECURITY;
ALTER TABLE IF EXISTS skills FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_skills ON skills;
CREATE POLICY tenant_isolation_skills ON skills
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::int);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_unique_idx ON users (LOWER(email));

ALTER TABLE IF EXISTS portfolio_health_snapshots
  ALTER COLUMN composite_score DROP NOT NULL,
  ALTER COLUMN capacity_score DROP NOT NULL,
  ALTER COLUMN cost_score DROP NOT NULL,
  ALTER COLUMN risk_score DROP NOT NULL;

ALTER TABLE IF EXISTS model_version
  ALTER COLUMN mae_cost TYPE NUMERIC(12,4);
