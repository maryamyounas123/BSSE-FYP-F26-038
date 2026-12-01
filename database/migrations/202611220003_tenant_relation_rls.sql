-- Validate tenant ownership of related rows as well as each row's own tenant_id.
-- These checks run under the same app.tenant_id context as the row policy.

DROP POLICY IF EXISTS tenant_scope_current ON allocations;
CREATE POLICY tenant_scope_current ON allocations FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM employees e WHERE e.id = allocations.employee_id AND e.tenant_id = allocations.tenant_id)
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = allocations.project_id AND p.tenant_id = allocations.tenant_id)
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM employees e WHERE e.id = allocations.employee_id AND e.tenant_id = allocations.tenant_id)
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = allocations.project_id AND p.tenant_id = allocations.tenant_id)
  );

DROP POLICY IF EXISTS tenant_scope_current ON budget_change_requests;
CREATE POLICY tenant_scope_current ON budget_change_requests FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = budget_change_requests.project_id AND p.tenant_id = budget_change_requests.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = budget_change_requests.requested_by AND u.tenant_id = budget_change_requests.tenant_id)
    AND (decided_by IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = budget_change_requests.decided_by AND u.tenant_id = budget_change_requests.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = budget_change_requests.project_id AND p.tenant_id = budget_change_requests.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = budget_change_requests.requested_by AND u.tenant_id = budget_change_requests.tenant_id)
    AND (decided_by IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = budget_change_requests.decided_by AND u.tenant_id = budget_change_requests.tenant_id))
  );

DROP POLICY IF EXISTS tenant_scope_current ON capacity_alert_resolutions;
CREATE POLICY tenant_scope_current ON capacity_alert_resolutions FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM employees e WHERE e.id = capacity_alert_resolutions.employee_id AND e.tenant_id = capacity_alert_resolutions.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = capacity_alert_resolutions.resolved_by AND u.tenant_id = capacity_alert_resolutions.tenant_id)
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM employees e WHERE e.id = capacity_alert_resolutions.employee_id AND e.tenant_id = capacity_alert_resolutions.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = capacity_alert_resolutions.resolved_by AND u.tenant_id = capacity_alert_resolutions.tenant_id)
  );

DROP POLICY IF EXISTS tenant_scope_current ON demand_request_history;
CREATE POLICY tenant_scope_current ON demand_request_history FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM demand_requests d WHERE d.id = demand_request_history.request_id AND d.tenant_id = demand_request_history.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = demand_request_history.actor_id AND u.tenant_id = demand_request_history.tenant_id)
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM demand_requests d WHERE d.id = demand_request_history.request_id AND d.tenant_id = demand_request_history.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = demand_request_history.actor_id AND u.tenant_id = demand_request_history.tenant_id)
  );

DROP POLICY IF EXISTS tenant_scope_current ON demand_requests;
CREATE POLICY tenant_scope_current ON demand_requests FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = demand_requests.submitted_by AND u.tenant_id = demand_requests.tenant_id)
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = demand_requests.submitted_by AND u.tenant_id = demand_requests.tenant_id)
  );

DROP POLICY IF EXISTS tenant_scope_current ON generated_reports;
CREATE POLICY tenant_scope_current ON generated_reports FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = generated_reports.generated_by AND u.tenant_id = generated_reports.tenant_id)
    AND (scope_project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id = generated_reports.scope_project_id AND p.tenant_id = generated_reports.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = generated_reports.generated_by AND u.tenant_id = generated_reports.tenant_id)
    AND (scope_project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id = generated_reports.scope_project_id AND p.tenant_id = generated_reports.tenant_id))
  );

DROP POLICY IF EXISTS tenant_scope_current ON leaves;
CREATE POLICY tenant_scope_current ON leaves FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM employees e WHERE e.id = leaves.employee_id AND e.tenant_id = leaves.tenant_id)
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM employees e WHERE e.id = leaves.employee_id AND e.tenant_id = leaves.tenant_id)
  );

DROP POLICY IF EXISTS tenant_scope_current ON notifications;
CREATE POLICY tenant_scope_current ON notifications FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = notifications.recipient_id AND u.tenant_id = notifications.tenant_id)
    AND EXISTS (SELECT 1 FROM leaves l WHERE l.id = notifications.related_leave_id AND l.tenant_id = notifications.tenant_id)
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = notifications.recipient_id AND u.tenant_id = notifications.tenant_id)
    AND EXISTS (SELECT 1 FROM leaves l WHERE l.id = notifications.related_leave_id AND l.tenant_id = notifications.tenant_id)
  );

DROP POLICY IF EXISTS tenant_scope_current ON overload_rules;
CREATE POLICY tenant_scope_current ON overload_rules FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = overload_rules.updated_by AND u.tenant_id = overload_rules.tenant_id)
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = overload_rules.updated_by AND u.tenant_id = overload_rules.tenant_id)
  );

DROP POLICY IF EXISTS tenant_scope_current ON project_managers;
CREATE POLICY tenant_scope_current ON project_managers FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = project_managers.project_id AND p.tenant_id = project_managers.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = project_managers.user_id AND u.tenant_id = project_managers.tenant_id)
    AND (assigned_by IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = project_managers.assigned_by AND u.tenant_id = project_managers.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = project_managers.project_id AND p.tenant_id = project_managers.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = project_managers.user_id AND u.tenant_id = project_managers.tenant_id)
    AND (assigned_by IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = project_managers.assigned_by AND u.tenant_id = project_managers.tenant_id))
  );

DROP POLICY IF EXISTS tenant_scope_current ON tenant_invites;
CREATE POLICY tenant_scope_current ON tenant_invites FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND (employee_id IS NULL OR EXISTS (SELECT 1 FROM employees e WHERE e.id = tenant_invites.employee_id AND e.tenant_id = tenant_invites.tenant_id))
    AND (invited_by IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = tenant_invites.invited_by AND u.tenant_id = tenant_invites.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND (employee_id IS NULL OR EXISTS (SELECT 1 FROM employees e WHERE e.id = tenant_invites.employee_id AND e.tenant_id = tenant_invites.tenant_id))
    AND (invited_by IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = tenant_invites.invited_by AND u.tenant_id = tenant_invites.tenant_id))
  );

DROP POLICY IF EXISTS tenant_scope_current ON users;
CREATE POLICY tenant_scope_current ON users FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND (employee_id IS NULL OR EXISTS (SELECT 1 FROM employees e WHERE e.id = users.employee_id AND e.tenant_id = users.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND (employee_id IS NULL OR EXISTS (SELECT 1 FROM employees e WHERE e.id = users.employee_id AND e.tenant_id = users.tenant_id))
  );

DROP POLICY IF EXISTS tenant_scope_current ON weekly_time_entries;
CREATE POLICY tenant_scope_current ON weekly_time_entries FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM employees e WHERE e.id = weekly_time_entries.employee_id AND e.tenant_id = weekly_time_entries.tenant_id)
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = weekly_time_entries.project_id AND p.tenant_id = weekly_time_entries.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = weekly_time_entries.entered_by AND u.tenant_id = weekly_time_entries.tenant_id)
    AND (decided_by IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = weekly_time_entries.decided_by AND u.tenant_id = weekly_time_entries.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM employees e WHERE e.id = weekly_time_entries.employee_id AND e.tenant_id = weekly_time_entries.tenant_id)
    AND EXISTS (SELECT 1 FROM projects p WHERE p.id = weekly_time_entries.project_id AND p.tenant_id = weekly_time_entries.tenant_id)
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = weekly_time_entries.entered_by AND u.tenant_id = weekly_time_entries.tenant_id)
    AND (decided_by IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = weekly_time_entries.decided_by AND u.tenant_id = weekly_time_entries.tenant_id))
  );

DROP POLICY IF EXISTS tenant_scope_current ON what_if_scenarios;
CREATE POLICY tenant_scope_current ON what_if_scenarios FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = what_if_scenarios.created_by AND u.tenant_id = what_if_scenarios.tenant_id)
    AND (project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id = what_if_scenarios.project_id AND p.tenant_id = what_if_scenarios.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = what_if_scenarios.created_by AND u.tenant_id = what_if_scenarios.tenant_id)
    AND (project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id = what_if_scenarios.project_id AND p.tenant_id = what_if_scenarios.tenant_id))
  );

DROP POLICY IF EXISTS tenant_scope_current ON audit_events;
CREATE POLICY tenant_scope_current ON audit_events FOR ALL
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND (actor_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = audit_events.actor_id AND u.tenant_id = audit_events.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND (actor_id IS NULL OR EXISTS (SELECT 1 FROM users u WHERE u.id = audit_events.actor_id AND u.tenant_id = audit_events.tenant_id))
  );

REVOKE TRUNCATE ON public.audit_events FROM portfolioiq_app;
