/**
 * Runtime schema probes — check whether optional columns exist before
 * building queries that reference them.
 *
 * These columns are added by migration
 * 202612100001_fix_employee_skills_columns.sql (must be run as neondb_owner).
 * Until that migration is applied the GET /api/employees and
 * GET/PUT /api/employees/[id] routes fall back to returning 0 / false
 * defaults so the endpoint returns 200 instead of crashing with 42703.
 *
 * The result is cached for the lifetime of the process — no extra round-trips
 * on every request.
 */

import { rawPool } from '@/lib/db'

let _hasExtended: Promise<boolean> | null = null

/**
 * Returns true when employee_skills has the extended columns
 * (years_experience, certified, projects_done).
 */
export function employeeSkillsHasExtendedColumns(): Promise<boolean> {
  if (!_hasExtended) {
    _hasExtended = rawPool
      .query(
        `SELECT 1
         FROM information_schema.columns
         WHERE table_schema = 'public'
           AND table_name   = 'employee_skills'
           AND column_name  = 'years_experience'
         LIMIT 1`,
      )
      .then((r) => (r.rowCount ?? 0) > 0)
      .catch(() => false)
  }
  return _hasExtended
}

/** Call this after successfully applying the migration so the probe is re-checked. */
export function invalidateSchemaProbes(): void {
  _hasExtended = null
}
