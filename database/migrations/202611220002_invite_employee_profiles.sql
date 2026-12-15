-- Allow Team Member invitations to link an existing employee profile.
-- Deleting a profile leaves the invitation valid; acceptance will create a new profile.
ALTER TABLE tenant_invites
  ADD COLUMN IF NOT EXISTS employee_id INTEGER
  REFERENCES employees(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS tenant_invites_tenant_employee_idx
  ON tenant_invites (tenant_id, employee_id);

CREATE UNIQUE INDEX IF NOT EXISTS tenant_invites_pending_employee_unique
  ON tenant_invites (tenant_id, employee_id)
  WHERE status = 'Pending' AND employee_id IS NOT NULL;
