# C2 Admin Custom Roles — implementation handoff

## Included

- Tenant-scoped `workspace_custom_roles` table with RLS and least-privilege grants for `portfolioiq_app`.
- Admin UI on **Permissions → Role permissions** to create a role using a searchable suggestion catalog or enter a new name.
- Custom roles appear in the role-permissions selector. Their permissions start unchecked and can be saved using the existing explicit Save Permissions workflow.
- Custom role names are accepted by session validation and permission resolution; a custom role receives no implicit permissions until an Admin explicitly configures them.
- Users & Roles can assign a custom role to an account and send an invitation for a custom role.
- Workspace-branded login role selector includes that tenant's active custom roles.
- Custom role API supports list, create, rename (including updating assigned users and permission rows transactionally), and archive. Archiving is blocked while accounts still use the role.
- Employee profile linkage remains mandatory only for the built-in staff roles. Custom roles are account-only unless a future requirement defines otherwise.

## Database migration required

Run `database/migrations/202611280001_admin_custom_roles.sql` against the intended Neon branch/database while connected as the database owner. Do not run it on production unless that is the explicitly intended branch. The migration:

- creates `workspace_custom_roles`;
- enables and forces tenant RLS;
- grants table/sequence access to `portfolioiq_app`;
- expands the role constraint on `workspace_role_permissions` to allow tenant-owned custom role names.

## Important behavior

- `Admin` is reserved and cannot be created, renamed, or archived as a custom role.
- A custom role starts with zero permissions. This is deliberate and avoids accidental access.
- Custom role names are unique per tenant without case sensitivity.
- Do not manually insert custom role names into `users.role`; create the role first in the Admin UI.

## Verification still required in the user's environment

1. Apply the migration on the intended Neon branch.
2. Sign in as Admin and create a custom role (e.g. Product Owner).
3. Configure and save selected permissions; refresh `/permissions` and confirm the saved checks remain selected.
4. Invite a user with the custom role, accept the invite, sign in through the workspace URL, and verify direct page/API access follows its saved permissions.
5. Rename the custom role and confirm assigned accounts and permission rows use the new name.
6. Confirm a role cannot be archived while assigned to any account.
7. Repeat in a second tenant and confirm the custom role is not visible across tenants.

Build/typecheck was not verified in this environment because dependencies could not be installed. No Neon migration was executed here.
