CREATE UNIQUE INDEX IF NOT EXISTS holidays_tenant_date_unique
  ON holidays (tenant_id, holiday_date);
