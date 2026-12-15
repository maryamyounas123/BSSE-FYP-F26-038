# Dedicated PostgreSQL runtime role for tenant RLS

Run this as the database owner/migration role in the target Neon database. Choose a long random password and replace the example value before execution. Do not commit the password or paste it into chat.

```sql
-- Run once. The runtime role must not own tenant tables and must not bypass RLS.
CREATE ROLE portfolioiq_app
  LOGIN
  PASSWORD 'REPLACE_WITH_A_LONG_RANDOM_PASSWORD'
  NOSUPERUSER
  NOCREATEDB
  NOCREATEROLE
  NOINHERIT
  NOBYPASSRLS;

-- Replace neondb if the database has another name.
GRANT CONNECT ON DATABASE neondb TO portfolioiq_app;
GRANT USAGE ON SCHEMA public TO portfolioiq_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO portfolioiq_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO portfolioiq_app;

-- The example assumes the migration objects are created by neondb_owner.
-- Replace that owner name if your migrations use a different owner role.
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO portfolioiq_app;
ALTER DEFAULT PRIVILEGES FOR ROLE neondb_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO portfolioiq_app;
```

After creating the role, change the local `DATABASE_URL` to the Neon connection string for `portfolioiq_app`. Keep the owner connection separate and use it only for migrations/administration. If your Neon plan or role permissions do not allow `CREATE ROLE`, create the role through the Neon role-management interface or ask the database administrator to do it.

Verify the runtime role before deploying the RLS migration:

```sql
SELECT current_user, rolsuper, rolbypassrls
FROM pg_roles
WHERE rolname = current_user;
```

The result for `portfolioiq_app` must show `rolsuper = false` and `rolbypassrls = false`. Also verify that the runtime role has not become the owner of the protected tables. `FORCE ROW LEVEL SECURITY` is part of the migration, but superusers and roles with `BYPASSRLS` can still bypass policies.

After the broad table grants above, keep the audit log insert-only for the application role:

```sql
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_events FROM portfolioiq_app;
GRANT SELECT, INSERT ON TABLE public.audit_events TO portfolioiq_app;
```

The existing audit-events migration also adds database triggers that reject UPDATE and DELETE, so the log remains append-only even if a later grant is accidentally broadened.
