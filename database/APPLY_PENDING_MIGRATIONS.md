# Pending Neon database changes

Apply these scripts only to the intended Neon **working branch** (`before-final-hardening` unless you have selected another) using the database **owner/migration role**, not the `portfolioiq_app` runtime role. Do not apply to the production branch without an explicit backup.

## Step 1 — Confirm prerequisites

1. Confirm the Neon console is connected to the intended working branch, not production.
2. Take a Neon branch backup or confirm a point-in-time recovery window.
3. Check whether `202611210001_add_audit_events.sql` and `202611220001_add_tenant_rls_and_invite_tokens.sql` are already applied. Do not re-run them.

---

## Step 2 — Verified applied (no action needed)

The following have been confirmed applied to the live `before-final-hardening` branch:

| Migration | Purpose |
|---|---|
| `202611220002` | Invite employee profile linkage |
| `202611220003` | Tenant relation RLS |
| `202611230001` | Expand company profile |
| `202611230002` | Normalize user disabled status |
| `202611250001` | Expand workspace roles |
| `202611250002` | Workspace permissions tables |
| `202611280001` | Admin custom roles |
| `202611290001` | Staffing optimizer (hourly_rate, recommendation tables) |
| `202611300001` | Team assignment allocation links RLS |
| `202611300002` | Notifications project assignment |
| `202612020001` | Portfolio health (deprecated – superseded by 202612030001) |
| `202612040001` | C5 ML zero masking |
| `202612040002` | C5 health null variance |
| `202612040003` | C5 complete schema |
| `202612040004` | C5 final hardening |
| `202612040005` | Audit remediation schema |
| `202612040006` | C2 tenant relation hardening |

---

## Step 3 — PENDING: Apply this migration (required)

**Run this single migration file** as the database owner role in the Neon SQL editor:

```
database/migrations/202612030001_complete_audit_schema.sql
```

**What it creates:**

| Object | Feature | Impact if missing |
|---|---|---|
| `import_row_error` table | C6 | Per-row import errors not persisted; silently skipped |
| `column_mapping` table | C6 | Column mapping presets unavailable |
| `import_runs.rolled_back_at` column | C6 | Rollback timestamp missing; rollback works via status column only |
| `allocations_tenant_emp_proj_week_uniq` UNIQUE constraint | C1 | No DB-level duplicate allocation prevention |
| `allocations_hours_positive_check` CHECK constraint | C1 | No DB-level hours boundary enforcement |
| `project_health_snapshot` updated schema | P2 | Missing `budget_status` column if only `202612020001` applied |
| `project_snapshot`, `model_version`, `prediction_result` tables | C5 | Already verified present — migration handles IF NOT EXISTS |

**Safe to apply because:** Every statement uses `IF NOT EXISTS` / `IF EXISTS` guards or `ON CONFLICT DO UPDATE`. Running it twice is harmless.

**How to apply:**
1. Open the Neon console → SQL Editor → branch: `before-final-hardening`
2. Paste and run the contents of `database/migrations/202612030001_complete_audit_schema.sql`
3. Confirm zero errors in the output
4. Restart the Next.js application (`npm run dev` or redeploy)

---

## Step 4 — After applying 202612030001

Run the runtime-role verification script from the Neon SQL editor connected as `portfolioiq_app`:

```sql
-- From database/security/verify_runtime_rls.sql
```

Then run the Node.js DB state check:

```bash
node scripts/verify-c2-security.mjs
```

---

## Step 5 — Grant application role permissions (if needed)

If `portfolioiq_app` does not automatically inherit table grants via `ALTER DEFAULT PRIVILEGES`, run:

```sql
GRANT SELECT, INSERT, UPDATE, DELETE ON public.import_row_error TO portfolioiq_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.column_mapping     TO portfolioiq_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public             TO portfolioiq_app;
```

---

## Notes

- The application runtime role (`portfolioiq_app`) must remain non-owner, non-superuser, and without `BYPASSRLS`.
- Never commit database credentials to source code or documentation.
- Do not apply migrations across branches without explicit confirmation.
