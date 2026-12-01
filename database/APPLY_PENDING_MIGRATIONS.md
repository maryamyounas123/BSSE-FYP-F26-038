# Pending Neon database changes

Apply these scripts only to the intended Neon **working branch** (for this project, use the backed-up `before-final-hardening` branch unless you have explicitly selected another branch) using the database owner/migration role, not the `portfolioiq_app` runtime role. Do not apply them to the production branch unless you have explicitly approved that change and confirmed a restorable backup.

Before applying anything:

1. Confirm the Neon console is connected to the intended working branch, not production. Take a fresh Neon branch/backup or confirm a restorable point-in-time recovery window.
2. Check whether `202611210001_add_audit_events.sql` and `202611220001_add_tenant_rls_and_invite_tokens.sql` have already been applied. Do not re-run earlier migrations blindly if you use a migration-history process.
3. If those prerequisites are present, apply the pending scripts below in this exact order:
   - `migrations/202611220002_invite_employee_profiles.sql`
   - `migrations/202611220003_tenant_relation_rls.sql`
   - `migrations/202611230001_expand_company_profile.sql`
   - `migrations/202611230002_normalize_user_disabled_status.sql`
   - `migrations/202611250001_expand_workspace_roles.sql`
   - `migrations/202611250002_workspace_permissions.sql`
4. Apply `security/portfolioiq_app_audit_privileges.sql` as the database owner after the runtime role exists and has the base table grants.
5. Confirm all scripts finish without errors before starting the updated application.

The migration scripts are additive/idempotent where practical. Do not paste database passwords into source files or commit connection strings. The application runtime role should remain a non-owner, non-superuser role without `BYPASSRLS`.

### What the two new migrations add

`202611250001_expand_workspace_roles.sql` — Updates the `users` table constraint so that the four employee-linked roles (Team Member, HR & Operations Manager, Finance Manager, QA Engineer) each require an `employee_id` link. Admin, Portfolio Manager, and Project Manager remain account-only roles.

`202611250002_workspace_permissions.sql` — Creates the `workspace_role_permissions` and `workspace_user_permissions` tables that store role-level and individual-user permission overrides. These tables are tenant-scoped with RLS policies and allow the Permissions page to persist configuration to PostgreSQL. Required for the permissions system to function.
