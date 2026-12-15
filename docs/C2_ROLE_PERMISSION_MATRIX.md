# C2 Role and Permission Matrix

This document describes the current seven workspace roles and the intended page/API access model.

## Workspace roles

- **Admin** — full workspace administration, permission management, users, audit log, and settings.
- **Portfolio Manager** — workspace-wide portfolio, projects, people, capacity, planning, reporting, and budget workflows.
- **Project Manager** — assigned-project and assigned-team workflows only; project assignment is enforced by `project_managers`.
- **Team Member** — own employee profile, own leave, own weekly hours, and assigned work only.
- **HR & Operations Manager** — people, leave, time-entry approvals, reports, holidays, and permitted user viewing.
- **Finance Manager** — project and budget visibility, budget changes, finance reports, and demand review.
- **QA Engineer** — assigned project visibility, own profile, own leave, own time entries, and permitted reports.

## Enforcement rules

- `proxy.ts` verifies the signed session and then checks the active database-backed session, current database role, and page permission before rendering protected pages.
- `AppShell` hides navigation items using the effective permission list from `/api/me/permissions`; this is a usability boundary, not the only security boundary.
- Every protected API route independently authenticates with `getAuthUser` (directly or through `authorizeApiRequest`) and checks its required permission.
- API authorization must use the role stored in the database. A role selected in a browser form is never trusted as the caller's role.
- Project Manager access is limited through `project_managers` assignments, not merely by tenant membership.
- Team Member and QA Engineer data access is scoped to the authenticated account's linked `employee_id` and permitted assigned work.
- Admin-only permission-management APIs return 403 for all non-Admin roles.
- Disabled users and revoked/expired sessions fail database-backed `getAuthUser` validation.
- Role changes and disabling an account delete that account's active `auth_sessions`; subsequent requests must authenticate against the current database role/status.
- Permission and user/role changes are written to the append-only `audit_events` table.

## Database requirements

Apply the ordered migrations in `database/APPLY_PENDING_MIGRATIONS.md` to the intended Neon working branch. Keep the runtime connection on the restricted `portfolioiq_app` role; use the owner/migration role only for schema changes. Do not point development migrations at production without an explicit backup and approval.

## Verification still required before release

Run the automated helper tests and separately verify API 401/403 behavior, two-workspace isolation, Project Manager assignment boundaries, Team Member own-record boundaries, session revocation, audit event creation, and the Permissions page save/refresh workflow. Page-level helper tests alone do not prove API or database isolation.
