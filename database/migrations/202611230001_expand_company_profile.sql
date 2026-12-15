-- Extend workspace/company profile information used by onboarding and branded sign-in.
-- Additive and safe to re-run; existing workspace data is preserved.
ALTER TABLE tenant_settings
  ADD COLUMN IF NOT EXISTS industry VARCHAR(120),
  ADD COLUMN IF NOT EXISTS company_description TEXT,
  ADD COLUMN IF NOT EXISTS website VARCHAR(255),
  ADD COLUMN IF NOT EXISTS contact_email VARCHAR(254),
  ADD COLUMN IF NOT EXISTS contact_phone VARCHAR(40),
  ADD COLUMN IF NOT EXISTS logo_url VARCHAR(2048);
