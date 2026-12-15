CREATE TABLE IF NOT EXISTS demand_requests (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  title VARCHAR(180) NOT NULL,
  outcome TEXT NOT NULL,
  business_value VARCHAR(80) NOT NULL,
  urgency VARCHAR(80) NOT NULL,
  skills TEXT NOT NULL DEFAULT '',
  target_start DATE,
  target_end DATE,
  budget_cap NUMERIC(14, 2),
  status VARCHAR(32) NOT NULL DEFAULT 'business_review'
    CHECK (status IN ('business_review', 'portfolio_review', 'approved', 'rejected')),
  submitted_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT demand_requests_date_order CHECK (
    target_start IS NULL OR target_end IS NULL OR target_end >= target_start
  ),
  CONSTRAINT demand_requests_budget_nonnegative CHECK (
    budget_cap IS NULL OR budget_cap >= 0
  )
);

CREATE INDEX IF NOT EXISTS demand_requests_tenant_created_idx
  ON demand_requests (tenant_id, created_at DESC);

CREATE TABLE IF NOT EXISTS demand_request_history (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  request_id BIGINT NOT NULL REFERENCES demand_requests(id) ON DELETE CASCADE,
  actor_id INTEGER NOT NULL REFERENCES users(id),
  action VARCHAR(32) NOT NULL
    CHECK (action IN ('submitted', 'approved', 'rejected', 'commented')),
  comment TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS demand_request_history_tenant_request_idx
  ON demand_request_history (tenant_id, request_id, created_at);

CREATE TABLE IF NOT EXISTS budget_change_requests (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title VARCHAR(180) NOT NULL,
  requested_amount NUMERIC(14, 2) NOT NULL CHECK (requested_amount > 0),
  reason TEXT NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by INTEGER NOT NULL REFERENCES users(id),
  decided_by INTEGER REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT budget_change_decision_consistency CHECK (
    (status = 'pending' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'pending' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS budget_change_requests_tenant_project_idx
  ON budget_change_requests (tenant_id, project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS weekly_time_entries (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  project_id INTEGER NOT NULL REFERENCES projects(id),
  week_start DATE NOT NULL,
  hours NUMERIC(5, 2) NOT NULL CHECK (hours > 0 AND hours <= 168),
  notes TEXT NOT NULL DEFAULT '',
  status VARCHAR(16) NOT NULL DEFAULT 'submitted'
    CHECK (status IN ('submitted', 'approved', 'rejected')),
  entered_by INTEGER NOT NULL REFERENCES users(id),
  decided_by INTEGER REFERENCES users(id),
  decided_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT weekly_time_entries_decision_consistency CHECK (
    (status = 'submitted' AND decided_by IS NULL AND decided_at IS NULL)
    OR (status <> 'submitted' AND decided_by IS NOT NULL AND decided_at IS NOT NULL)
  ),
  CONSTRAINT weekly_time_entries_employee_project_week_unique
    UNIQUE (tenant_id, employee_id, project_id, week_start)
);

CREATE INDEX IF NOT EXISTS weekly_time_entries_tenant_week_idx
  ON weekly_time_entries (tenant_id, week_start, status);

CREATE TABLE IF NOT EXISTS generated_reports (
  id BIGSERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  report_type VARCHAR(64) NOT NULL,
  scope_project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  output_format VARCHAR(16) NOT NULL CHECK (output_format IN ('csv', 'print')),
  snapshot JSONB NOT NULL,
  generated_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT generated_reports_period_order CHECK (period_end >= period_start)
);

CREATE INDEX IF NOT EXISTS generated_reports_tenant_created_idx
  ON generated_reports (tenant_id, created_at DESC);
