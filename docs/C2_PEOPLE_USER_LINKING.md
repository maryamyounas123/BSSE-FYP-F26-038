# C2 People and Users linking visibility patch

This batch improves the visibility of the existing tenant-scoped employee-to-user relationship.

## Changes

- The People directory API now joins `employees` to `users` on both `employee_id` and `tenant_id` and returns `account_email` and `account_role`.
- The People directory shows whether an employee has a linked workspace login, and displays the linked account email and workspace role when present.
- The employee profile API resolves the linked account by the tenant-scoped `employee_id` relationship instead of filtering by a hard-coded list of built-in role names.
- Existing account-link creation, invite acceptance, unique employee link constraints, and tenant checks are preserved.

## Database

No additional migration is required for this visibility patch. It uses the existing `users.employee_id` relationship and tenant keys. The earlier custom-role migration remains a separate required Neon migration and must be applied to the intended non-production branch before testing custom roles.

## Verification still required

- Sign in as an Admin and open People; employees without accounts should show `No login linked`.
- Invite a Team Member against an existing employee profile and accept the invitation.
- Refresh People and confirm the employee row shows the linked email and workspace role.
- Open the employee profile and confirm the same account email appears.
- Confirm another tenant cannot see the employee or linked account.
