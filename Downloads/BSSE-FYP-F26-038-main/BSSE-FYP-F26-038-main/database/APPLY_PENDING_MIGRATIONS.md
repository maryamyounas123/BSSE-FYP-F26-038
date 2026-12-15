# Pending Neon database changes

Apply these scripts only to the intended Neon **working branch** (`before-final-hardening` unless you have selected another) using the database **owner/migration role**, not the `portfolioiq_app` runtime role. Do not apply to the production branch without an explicit backup.

## Migration status and order

There is no migration-history table, so the status notes below are not proof of what ran on the current database. Check the actual schema before applying a migration, especially where a later migration is recorded as applied but an earlier one is still marked pending.

| Order | Migration | Status from current evidence |
|---|---|---|
| 1 | `202611210001_add_audit_events.sql` | Unverified; Step 1 below says to check it |
| 2 | `202611220001_add_tenant_rls_and_invite_tokens.sql` | Unverified; Step 1 below says to check it |
| 3 | `202612030001_complete_audit_schema.sql` | Marked pending below, but later `20261204` migrations are recorded as applied; it also aggregates/deletes duplicate allocations across tenants |
| 4 | `202612080001_employee_recommendation_scoring.sql` | Missing scoring fields confirmed; its scoring changes are included in the consolidated migration below |
| 5 | `202612090001_reconcile_employee_recommendation_schema.sql` | New consolidated migration; apply this instead of running `202612080001` separately |

The other migrations are recorded as verified applied in Step 2. Because the evidence conflicts on `202612030001`, do not infer that every migration before `20261204` is applied or rerun the `20261204` migrations blindly.

Under the tenant-2-only data rule, do not run `202611220001` or `202612030001` unchanged if the schema checks show them missing: the former backfills slugs across tenants, and the latter merges/deletes allocations across tenants. Review/scope those data changes separately before applying.

To check the schema rather than rely on a filename list, run this read-only query in pgAdmin:

```sql
SELECT table_name, column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND (
    (table_name = 'employee_skills'
      AND column_name IN ('years_experience', 'certified', 'projects_done'))
    OR (table_name = 'team_requirements' AND column_name = 'tenant_id')
  )
ORDER BY table_name, ordinal_position;
```

The new migration only backfills `team_requirements` rows whose project belongs to tenant 2. If any row still has a null or mismatched `tenant_id` (including rows for other tenants), it intentionally skips `NOT NULL`, the tenant index, and the new tenant-scoped policy. Do not broaden that data update without authorization for the other tenants.

Keep an owner-run record of applied filenames outside the application database, or introduce a migration-history mechanism in a separately reviewed change. Do not use the runtime role for migrations.

For tenant-2 employee cleanup, run `database/checks/tenant_2_employee_duplicates_preview.sql` first and review both result sets. Only then run `database/checks/tenant_2_employee_dedup.sql`; it repoints discovered employee references and aborts on uniqueness conflicts rather than discarding conflicting records. Run `database/seeds/20261209_tenant_2_employee_skills.sql` after deduplication to add missing demo-model skill rows without overwriting existing rows.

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

## Step 3 — `202612030001`: verify and review before applying

This migration is marked pending in the historical notes, but later `20261204` migrations are recorded as applied. Its schema objects are:

| Object | Feature | Impact if missing |
|---|---|---|
| `import_row_error` table | C6 | Per-row import errors not persisted; silently skipped |
| `column_mapping` table | C6 | Column mapping presets unavailable |
| `import_runs.rolled_back_at` column | C6 | Rollback timestamp missing; rollback works via status column only |
| `allocations_tenant_emp_proj_week_uniq` UNIQUE constraint | C1 | No DB-level duplicate allocation prevention |
| `allocations_hours_positive_check` CHECK constraint | C1 | No DB-level hours boundary enforcement |
| `project_health_snapshot` updated schema | P2 | Missing `budget_status` column if only `202612020001` applied |
| `project_snapshot`, `model_version`, `prediction_result` tables | C5 | Already verified present — migration handles IF NOT EXISTS |

Do **not** run this migration unchanged under the tenant-2-only data rule. Its allocation aggregation/update/delete runs across all tenants, even though its grouping key includes `tenant_id`. Check which schema objects are absent; if any are needed, scope its allocation data operation to tenant 2 or obtain explicit authorization before changing other tenants' allocation rows.

## Step 4 — After confirming/applying reviewed schema changes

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
