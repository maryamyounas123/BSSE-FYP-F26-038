# Expand workspace roles

Run `202611250001_expand_workspace_roles.sql` once in the Neon SQL Editor on the same branch used by the local project's `DATABASE_URL`.

This changes only the `users` employee-profile check constraint. It does not change existing users, delete data, or modify production unless you explicitly select the production branch.

The four employee-linked roles are Team Member, HR & Operations Manager, Finance Manager, and QA Engineer. Admin, Portfolio Manager, and Project Manager remain account-only roles in this implementation.
