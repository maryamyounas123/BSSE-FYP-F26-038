# C2 Role and Permission Matrix

This document records the page-level role policy implemented by `src/lib/role-access.ts`.
It is a UI/navigation boundary only; every API must independently enforce authorization.

| Capability / area | Admin | Portfolio Manager | Project Manager | Team Member |
|---|---:|---:|---:|---:|
| Workspace-wide portfolio overview | Yes | Yes | Assigned projects only | Own work overview only |
| Create/manage projects | Yes | Yes | Assigned projects only, subject to API policy | No |
| Planner, availability and team capacity | Yes | Yes | Assigned project/team scope only | No |
| People directory | Yes | Yes | Assigned team scope only | No; own profile/work data only |
| Team recommendations and scenarios | Yes | Yes | Assigned projects only | No |
| Demand requests | Yes | Yes | View/manage within API policy | Own requests only through permitted API |
| Weekly hours | Yes | Yes | Assigned project/team scope | Own hours only |
| Leave | Yes | Yes | Assigned team scope | Submit/withdraw own requests |
| Reports | Yes | Yes | Assigned project scope only | No |
| Users and Roles | Yes | No | No | No |
| Audit Log | Yes | No | No | No |
| Workspace Settings | Yes | No | No | No |

## Enforcement rules

- `src/proxy.ts` and `AppShell` use `canAccessPage` to guard page navigation and direct page URLs.
- API routes must use the authenticated database-backed user from `getAuthUser`, not a client-selected role.
- Project Manager data access must be scoped through `project_managers` assignments; a tenant match alone is insufficient.
- Team Member data access must be scoped to `AuthUser.employeeId` and/or the authenticated user ID.
- Admin-only APIs must return 403 for all other roles.
- Disabled users and revoked sessions must fail `getAuthUser` validation.
- Role changes and disable actions must revoke active sessions; the next login/session must use the database's current role.

## Verification

Run `npm test` for the automated helper tests. These tests verify the page-level matrix only; API authorization, database RLS, tenant-leak and project-assignment integration tests remain separate release gates.
