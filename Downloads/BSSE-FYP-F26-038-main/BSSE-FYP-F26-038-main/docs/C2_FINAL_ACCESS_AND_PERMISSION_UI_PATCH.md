# C2 access and Permissions UI patch

This patch makes the permission-aware proxy the active `src/proxy.ts` entrypoint and changes the Permissions page display rule so that role checkboxes are not preselected from code defaults.

## Runtime behavior
- Public authentication/onboarding routes remain public.
- Unauthenticated page requests redirect to `/login`; unauthenticated API requests receive HTTP 401.
- Authenticated page requests are reloaded from the database session via `getAuthUser`.
- `/permissions` remains Admin-only.
- Other mapped pages are checked against the current effective permission (`hasPermission`), including tenant/user overrides.
- Unmapped protected pages use the role page policy and fail closed when no policy exists.
- APIs continue to perform their own route-level authorization; proxy authentication is not a substitute for API authorization.

## Permissions UI behavior
- Role permission checkboxes display checked only when an explicit saved role override says `allowed = true`.
- Missing role override rows display unchecked; code defaults are not visually preselected.
- Existing draft, Save Permissions, Cancel, and batch persistence workflow is preserved.

## Important deployment note
This patch does not apply any Neon SQL or modify `.env`. Existing C2 permission tables are assumed to have already been created by migration `202611250002_workspace_permissions.sql`.
