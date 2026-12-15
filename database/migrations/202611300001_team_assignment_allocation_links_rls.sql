-- team_assignment_allocation_links is written by /api/team-recommendations/assign but was never
-- created or protected by any repo migration. Idempotent: creates it if absent, then enforces tenant RLS.
BEGIN;
CREATE TABLE IF NOT EXISTS public.team_assignment_allocation_links (
  id SERIAL PRIMARY KEY,
  tenant_id INTEGER NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  requirement_id INTEGER,
  team_assignment_id INTEGER,
  employee_id INTEGER,
  project_id INTEGER,
  allocation_id INTEGER,
  week_start DATE,
  target_hours NUMERIC
);
CREATE INDEX IF NOT EXISTS team_assignment_allocation_links_tenant_idx ON public.team_assignment_allocation_links (tenant_id);
ALTER TABLE public.team_assignment_allocation_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.team_assignment_allocation_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS team_assignment_allocation_links_tenant_isolation ON public.team_assignment_allocation_links;
CREATE POLICY team_assignment_allocation_links_tenant_isolation ON public.team_assignment_allocation_links
  USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer)
  WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer);
COMMIT;
