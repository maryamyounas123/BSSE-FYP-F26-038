# PortfolioIQ implementation handoff

This package contains the C1/C2 source updates prepared from the supplied project archive.

## Included code updates

- `proxy.ts` now checks the live database-backed session and current page permission before protected pages render. A signed but revoked/expired session or disabled account is redirected to sign-in; unauthorized page access is redirected to `/403`.
- `/api/me/permissions` now uses the shared API authentication guard before resolving effective permissions.
- Workspace settings save errors expose the underlying database message/code only in non-production mode, so a remaining Neon schema/privilege/RLS problem can be identified without exposing database details in production.
- `docs/C2_ROLE_PERMISSION_MATRIX.md` documents the seven workspace roles and the API/data-scope enforcement model.
- `database/APPLY_PENDING_MIGRATIONS.md` now explicitly targets the backed-up working branch and warns against applying migrations to production without approval.

## Important database boundary

The ZIP does not contain a real `.env`, and no Neon connection was used to alter your database. Apply only the pending SQL migrations listed in `database/APPLY_PENDING_MIGRATIONS.md` to the intended working branch, using the owner/migration role. Keep the app runtime connection on `portfolioiq_app`.

## Still not claimed as complete

The workspace settings failure cannot be conclusively diagnosed without the exact Neon runtime error. The updated development response now shows its database detail/code on the Workspace Settings page. The actual database fix, if the detail identifies a missing migration, privilege, or RLS policy, must be applied to the working Neon branch.

Automated tests, API integration tests, two-workspace isolation tests, role-assignment tests, and end-to-end browser verification have intentionally not been run as requested.
