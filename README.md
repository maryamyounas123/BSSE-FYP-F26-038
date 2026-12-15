# PortfolioIQ

A capacity planning and resource management application for delivery organizations. Manage projects, employee allocations, weekly capacity, leave, demand requests, and workspace permissions in one tenant-scoped workspace.

## Stack

- **Framework**: Next.js 16 App Router (React 19, TypeScript)
- **Styling**: Tailwind CSS v4, ShadCN
- **Database**: PostgreSQL via Neon serverless (`pg` Pool, no ORM)
- **Auth**: JWT session tokens (jose), bcrypt password hashing
- **Validation**: Zod
- **Auth guard**: `src/proxy.ts` — Next.js 16 proxy (replaces `middleware.ts`)

## Local setup

1. Use Node.js 20.9 or later.
2. Install dependencies:

   ```bash
   npm install
   ```

3. Create a `.env` file from `.env.example` and set your own values. The minimum required variable is `DATABASE_URL` pointing to the Neon **application runtime role** (not the owner role). Never commit `.env`.

4. Ensure the Neon database has all migrations applied (see [database/APPLY_PENDING_MIGRATIONS.md](database/APPLY_PENDING_MIGRATIONS.md)).

5. Start the development server:

   ```bash
   npm run dev
   ```

6. Open [http://localhost:3000](http://localhost:3000) and sign in with the Admin account that was created during workspace onboarding.

## Quality checks

```bash
npm run typecheck    # TypeScript — must exit 0
npm run lint         # ESLint — must exit 0
npm test             # 20 unit tests (capacity + RBAC) — must pass 20/20
npm run build        # Next.js production build — must exit 0
```

All four checks pass against the current codebase.

## Environment variables

| Variable | Required | Description |
|---|---|---|
| `DATABASE_URL` | Yes | PostgreSQL connection string for the `portfolioiq_app` runtime role |
| `JWT_SECRET` | Yes | Random secret (≥ 32 bytes) for signing session tokens |
| `RESEND_API_KEY` | No | Resend API key for invitation and password-reset emails |
| `RESEND_FROM_EMAIL` | No | Sender address for outgoing emails |

See `.env.example` for the exact format. Never put real credentials in source code or documentation.

## Neon migrations

See [`database/APPLY_PENDING_MIGRATIONS.md`](database/APPLY_PENDING_MIGRATIONS.md) for the required migration order and role requirements.

- Apply all migrations using the database owner/migration role, **not** the runtime `portfolioiq_app` role.
- After applying migrations, run `database/security/verify_runtime_rls.sql` as the runtime role to confirm policies.
- Use the `before-final-hardening` branch for development; never apply untested migrations directly to the production Neon branch.

## Security model

- Tenant isolation is enforced through PostgreSQL RLS policies and the `app.tenant_id` session variable set by the application on every query.
- The `portfolioiq_app` database role is a non-superuser, non-table-owner without `BYPASSRLS`. It has only the minimum grants required at runtime.
- All API routes require authentication via `getAuthUser`. Permission checks use the database-backed user record — never a client-supplied role.
- Sensitive operations use database transactions with row-level locks to prevent concurrent over-allocation.
- Important user, permission, employee, project, and allocation changes are recorded in the `audit_events` table.

## Role and permission model

Workspace roles (source of truth: `src/lib/roles.ts`):

| Role | Access level |
|---|---|
| Admin | Full workspace control; permissions cannot be reduced |
| Portfolio Manager | Portfolio-wide projects, people, capacity, budgets and reports |
| Project Manager | Assigned projects and their teams |
| HR & Operations Manager | People, leave, time entries, holidays |
| Finance Manager | Budgets, finance reports, demand request approval |
| QA Engineer | Assigned project views, own time and leave |
| Team Member | Own dashboard, weekly hours, and leave only |

Role-level and individual-user permission overrides are stored in `workspace_role_permissions` and `workspace_user_permissions` and are managed from the `/permissions` page (Admin only).

## Production deployment checklist

1. Apply all database migrations in order on the production Neon branch.
2. Set `DATABASE_URL`, `JWT_SECRET`, `RESEND_API_KEY`, and `RESEND_FROM_EMAIL` in the deployment environment.
3. Run `npm run build` and confirm exit code 0.
4. Run `database/security/verify_runtime_rls.sql` against the production database as the runtime role.
5. Smoke-test: log in as Admin, create a project, create an employee, assign an allocation, check the dashboard.
6. Confirm that a non-Admin user is redirected to `/403` when attempting `/permissions`, `/users`, `/audit`, and `/workspace`.
