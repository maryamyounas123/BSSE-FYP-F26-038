CREATE UNIQUE INDEX IF NOT EXISTS team_assignments_requirement_employee_unique
  ON team_assignments (requirement_id, employee_id)
  WHERE requirement_id IS NOT NULL AND employee_id IS NOT NULL;
