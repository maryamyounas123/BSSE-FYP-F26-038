-- Run this script while connected as the restricted application role (portfolioiq_app).
-- It is read-only and fails loudly if the live database role/RLS setup is unsafe.
DO $$
DECLARE
  role_is_super boolean;
  role_bypasses_rls boolean;
  owns_protected_tables boolean;
  unprotected_tables text;
  tables_without_write_policy text;
BEGIN
  SELECT rolsuper, rolbypassrls
    INTO role_is_super, role_bypasses_rls
  FROM pg_roles
  WHERE rolname = current_user;

  IF role_is_super IS DISTINCT FROM false OR role_bypasses_rls IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'Unsafe runtime role %: superuser=% BYPASSRLS=%',
      current_user, role_is_super, role_bypasses_rls;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind IN ('r', 'p')
      AND c.relowner = (SELECT oid FROM pg_roles WHERE rolname = current_user)
      AND (
        EXISTS (
          SELECT 1 FROM information_schema.columns col
          WHERE col.table_schema = 'public'
            AND col.table_name = c.relname
            AND col.column_name = 'tenant_id'
        )
        OR c.relname = 'tenants'
      )
  ) INTO owns_protected_tables;

  IF owns_protected_tables THEN
    RAISE EXCEPTION 'Runtime role % owns one or more tenant-protected tables', current_user;
  END IF;

  SELECT string_agg(format('%I (RLS=%s, FORCE=%s)', c.relname, c.relrowsecurity, c.relforcerowsecurity), ', ')
    INTO unprotected_tables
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
    AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);

  IF unprotected_tables IS NOT NULL THEN
    RAISE EXCEPTION 'Tenant tables missing ENABLE/FORCE ROW LEVEL SECURITY: %', unprotected_tables;
  END IF;

  SELECT string_agg(c.relname, ', ')
    INTO tables_without_write_policy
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
    AND NOT EXISTS (
      SELECT 1
      FROM pg_policy p
      WHERE p.polrelid = c.oid
        AND p.polcmd IN ('*', 'a', 'w')
        AND p.polqual IS NOT NULL
        AND p.polwithcheck IS NOT NULL
    );

  IF tables_without_write_policy IS NOT NULL THEN
    RAISE EXCEPTION 'Tenant tables missing a scoped ALL/INSERT/UPDATE policy with USING and WITH CHECK: %',
      tables_without_write_policy;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relname = 'tenants'
      AND c.relrowsecurity
      AND c.relforcerowsecurity
  ) THEN
    RAISE EXCEPTION 'tenants table is missing ENABLE/FORCE ROW LEVEL SECURITY';
  END IF;

  RAISE NOTICE 'RLS verification passed for runtime role %', current_user;
END
$$;

-- Audit log must be append-only for the runtime role.
DO $$
BEGIN
  IF to_regclass('public.audit_events') IS NOT NULL THEN
    IF has_table_privilege(current_user, 'public.audit_events', 'UPDATE')
       OR has_table_privilege(current_user, 'public.audit_events', 'DELETE')
       OR has_table_privilege(current_user, 'public.audit_events', 'TRUNCATE') THEN
      RAISE EXCEPTION 'Runtime role must not UPDATE, DELETE, or TRUNCATE audit_events';
    END IF;
    IF NOT has_table_privilege(current_user, 'public.audit_events', 'SELECT')
       OR NOT has_table_privilege(current_user, 'public.audit_events', 'INSERT') THEN
      RAISE EXCEPTION 'Runtime role requires SELECT and INSERT on audit_events';
    END IF;
  END IF;
END
$$;
