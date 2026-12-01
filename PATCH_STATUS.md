# Patch status — 23 November 2026

## Added in this patch

- `tests/capacity-calculations.test.cjs`: 14 automated tests that execute the actual helper functions from `src/lib/capacity.ts`.
- `npm run test:capacity`: command to run those tests.
- `database/security/verify_runtime_rls.sql`: read-only live-database verification for the runtime role, forced RLS on tenant tables, scoped write policies, and append-only audit privileges.
- `README.md`: local setup, quality-check commands, migration safety notes, and security guidance.

## Verification performed in this working copy

- `npm run test:capacity`: **14 passed, 0 failed**.
- The user's local run before this patch reported `npm run typecheck` and `npm run lint` completed without reported errors. Those two commands have not been rerun against this patch.
- The latest project archive already contained the C1 API route aliases/endpoints and C2 migration files checked during the preceding audit.

## Not verified / still requires the user's Neon environment

- The pending Neon migrations have not been applied or confirmed.
- `verify_runtime_rls.sql` has not been run against Neon.
- Live tenant-to-tenant isolation, endpoint authorization, invitation/reset flows, audit immutability, and database concurrency have not been integration-tested.
- The 50-parallel-booking test and its 100/1,000 repetition targets have not been run. The unit tests above are not a substitute.
- A production Next.js build has not been run in this working copy because project dependencies are not installed here.
- Frontend end-to-end flows and persistence after refresh still require integration/manual verification.

No `.env` file or database secret is included in this patch.

## C2 role-access hardening — 24 November 2026

- Replaced broad page access with an explicit four-role page allow-list in `src/lib/role-access.ts`.
- Team Members are limited to their own work overview (`/dashboard`), weekly hours (`/time-entries`), and leave (`/leave`). Personal alerts remain available through the AppShell notification menu; portfolio-wide capacity alerts are not exposed as a Team Member page.
- Project Managers and Portfolio Managers retain their work areas, while Users & Roles, Audit Log, and Workspace Settings remain Admin-only. Project Manager project/team data must still be filtered by assigned-project checks in API handlers.
- Added `tests/role-access.test.cjs` and `npm run test:rbac`; added `npm test` to run both capacity and role-access tests.
- Updated the Team Member dashboard's Assigned Projects card so it no longer links to the now-restricted People directory.
- Added `docs/security/C2_ROLE_PERMISSION_MATRIX.md` documenting the current page-level matrix and the required server-side enforcement.

### Verification performed for this change

- `node --test tests/role-access.test.cjs`: **6 passed, 0 failed**.
- `node --test tests/capacity-calculations.test.cjs`: **14 passed, 0 failed**.
- Typecheck, lint, Next production build, API authorization integration tests, and live Neon RLS tests have not been run in this working copy because dependencies and live runtime credentials are not present here.

This is a first C2 RBAC hardening patch, not a declaration that C2 is complete.
