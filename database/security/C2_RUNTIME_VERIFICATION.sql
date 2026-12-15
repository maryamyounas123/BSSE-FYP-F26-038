-- PortfolioIQ C2 runtime verification (READ ONLY)
-- Run this while connected as the application runtime role (portfolioiq_app),
-- on the before-final-hardening branch. This script does not change data or schema.

-- 1) Confirm the current role cannot bypass row-level security.
SELECT current_user AS connected_role, r.rolsuper AS is_superuser, r.rolbypassrls AS bypasses_rls
FROM pg_roles r
WHERE r.rolname = current_user;

-- 2) List public tenant-owned tables where RLS is not enabled or not forced.
-- Review any returned rows before calling tenant isolation complete.
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relkind IN ('r', 'p')
  AND EXISTS (
    SELECT 1 FROM information_schema.columns col
    WHERE col.table_schema = 'public'
      AND col.table_name = c.relname
      AND col.column_name = 'tenant_id'
  )
  AND (c.relrowsecurity = false OR c.relforcerowsecurity = false)
ORDER BY c.relname;

-- 3) Show tenant policies on public tables for manual review.
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, policyname;

-- 4) Confirm permission tables have RLS enabled and forced.
SELECT c.relname AS table_name,
       c.relrowsecurity AS rls_enabled,
       c.relforcerowsecurity AS rls_forced
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('workspace_role_permissions', 'workspace_user_permissions')
ORDER BY c.relname;

-- 5) Confirm audit log is append-only for the runtime role.
SELECT current_user AS connected_role,
       has_table_privilege(current_user, 'public.audit_events', 'SELECT') AS can_select,
       has_table_privilege(current_user, 'public.audit_events', 'INSERT') AS can_insert,
       has_table_privilege(current_user, 'public.audit_events', 'UPDATE') AS can_update,
       has_table_privilege(current_user, 'public.audit_events', 'DELETE') AS can_delete,
       has_table_privilege(current_user, 'public.audit_events', 'TRUNCATE') AS can_truncate;
