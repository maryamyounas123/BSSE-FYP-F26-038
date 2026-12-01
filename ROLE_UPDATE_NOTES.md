# PortfolioIQ C2 — Seven Workspace Roles (baseline integration)

This patch adds the agreed seven workspace roles across the account-management, invitation, authentication and session-validation flows:

1. Admin
2. Portfolio Manager
3. Project Manager
4. Team Member
5. HR & Operations Manager
6. Finance Manager
7. QA Engineer

Employee-profile linkage is required for Team Member, HR & Operations Manager, Finance Manager and QA Engineer. For invitations, the profile can be linked to an existing People record or created when the invitation is accepted. Admin, Portfolio Manager and Project Manager remain account-only roles in this baseline.

The three new roles are currently restricted to employee self-service pages (dashboard, time entries and leave). Their broader HR/operations, finance and QA permissions are intentionally NOT granted by this patch; those require the next dedicated permission-matrix and API-authorization implementation. This avoids accidentally granting broad manager permissions merely because the role can now be selected.

## Apply

1. Extract this ZIP into the existing project root, preserving folders.
2. In Neon SQL Editor, select the same branch used by the local project's `DATABASE_URL` and run `database/migrations/202611250001_expand_workspace_roles.sql`.
3. In the project terminal run `npm run typecheck`, then `npm run lint`.
4. Open Users & Roles and confirm all seven roles appear in both Create Account and Invite by Email.

Do not upload or replace `.env`. This patch does not include it.
