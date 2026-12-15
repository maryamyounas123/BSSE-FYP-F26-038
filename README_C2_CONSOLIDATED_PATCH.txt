PortfolioIQ C2 Consolidated Integration Patch

Apply
1. Extract this ZIP directly into the existing project root:
   C:\Users\Maryam Younas\Desktop\project_portfolioiq
2. Choose Replace files if Windows asks.
3. Do not delete or replace .env. This ZIP does not contain .env or package files.
4. Do not rerun database/migrations/202611250002_workspace_permissions.sql. The user has already executed it on before-final-hardening.

Included work
- Centralized server-side API authentication + permission guard applied to all protected route handlers present in the supplied src snapshot.
- Seven-role default permission catalog, including capacity management and request approval stages.
- Tenant-aware role/user permission resolution (individual override > role override > code default).
- Admin-only API for role and individual-user permission changes, with audit events.
- Current-user effective-permissions API.
- Dynamic AppShell navigation/page access based on effective permissions.
- Permission-aware Users & Roles, People, Leave, Weekly Hours, Requests and Dashboard UI.
- Job title catalog kept separate from workspace access roles.
- Employee create/list/update API validation and tenant/profile scoping.
- Staff invitations and role changes require an existing employee profile; workspace role is never written as an employee job title.
- Project Manager and employee-role project scoping in project/report/team recommendation/allocation flows.
- Read-only runtime RLS/audit privilege verification SQL at database/security/C2_RUNTIME_VERIFICATION.sql.

Database
- No new schema migration is included. Existing permission tables migration was already run by the user.
- C2_RUNTIME_VERIFICATION.sql is read-only and should be run later while connected as portfolioiq_app on before-final-hardening.

Verification limitations
- The uploaded source archive did not include package.json, lockfile, full database migrations, or a live Neon connection.
- Static TypeScript/TSX syntax parsing was performed on the supplied source snapshot. A full Next.js build, database runtime test, cross-tenant RLS test, and browser end-to-end test have not been run here.
- Do not consider C2 complete until the full build, read-only RLS review, role-by-role API tests, and two-workspace isolation tests pass.
