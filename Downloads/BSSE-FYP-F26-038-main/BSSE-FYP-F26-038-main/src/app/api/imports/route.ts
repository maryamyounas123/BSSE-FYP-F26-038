
import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { writeAuditEvent } from '@/lib/audit'

const MAX_REQUEST_BYTES = 4 * 1024

function readPositiveIds(value: unknown): number[] {
  if (!Array.isArray(value)) return []

  return value
    .map(Number)
    .filter((id) => Number.isSafeInteger(id) && id > 0)
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const authError = await authorizeApiRequest(request, 'workspace.manage')
    if (authError) return authError

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    }

    return await runWithTenantDbContext(user.tenantId, async () => {
      // Check whether rolled_back_at column exists (added by migration 202612030001).
      // If it doesn't, omit it from the query so the import history still loads.
      const colCheck = await pool.query(
        `SELECT EXISTS (
           SELECT FROM information_schema.columns
           WHERE table_schema = 'public'
             AND table_name = 'import_runs'
             AND column_name = 'rolled_back_at'
         ) AS has_rolled_back_at`,
      )
      const hasRolledBackAt: boolean = colCheck.rows[0]?.has_rolled_back_at === true

      const [runsRes, jiraRes] = await Promise.all([
        pool.query(
          `SELECT r.id, r.source_type, r.dataset, r.mode, r.file_name, r.status,
                  r.total_rows, r.inserted_count, r.updated_count, r.failed_count,
                  r.errors_json, r.summary_json, r.created_at,
                  ${hasRolledBackAt ? 'r.rolled_back_at,' : 'NULL AS rolled_back_at,'}
                  u.name AS actor_name
           FROM import_runs r
           LEFT JOIN users u ON u.id = r.created_by
           WHERE r.tenant_id = $1
           ORDER BY r.created_at DESC
           LIMIT 30`,
          [user.tenantId],
        ),
        pool.query(
          `SELECT base_url, user_email, project_keys, default_weekly_hours, last_tested_at, last_synced_at
           FROM jira_connections
           WHERE tenant_id = $1`,
          [user.tenantId],
        ),
      ])

      return NextResponse.json({
        runs: runsRes.rows.map((run) => {
          const total = Number(run.total_rows ?? 0)
          const failed = Number(run.failed_count ?? 0)
          const valid = Math.max(0, total - failed)
          const mappedPct = total > 0 ? Number(((valid / total) * 100).toFixed(1)) : 100

          return {
            ...run,
            id: Number(run.id),
            mapped_pct: mappedPct,
          }
        }),
        jiraConnection: jiraRes.rows[0] ?? null,
      })
    })
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const authError = await authorizeApiRequest(request, 'workspace.manage')
    if (authError) return authError

    if (!hasSameOrigin(request)) {
      return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
    }

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    }

    let body: unknown

    try {
      const contentLength = Number(request.headers.get('content-length') ?? 0)
      if (contentLength > MAX_REQUEST_BYTES) {
        return NextResponse.json(
          { success: false, message: 'Rollback request is too large.' },
          { status: 413 },
        )
      }

      const rawBody = await request.text()
      if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
        return NextResponse.json(
          { success: false, message: 'Rollback request is too large.' },
          { status: 413 },
        )
      }

      body = JSON.parse(rawBody)
    } catch {
      return NextResponse.json(
        { success: false, message: 'Invalid rollback request.' },
        { status: 400 },
      )
    }

    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { success: false, message: 'Invalid rollback request.' },
        { status: 400 },
      )
    }

    const requestBody = body as Record<string, unknown>
    const runId = Number(requestBody.runId)

    if (
      requestBody.action !== 'rollback' ||
      !Number.isSafeInteger(runId) ||
      runId <= 0
    ) {
      return NextResponse.json(
        { success: false, message: 'Invalid rollback request.' },
        { status: 400 },
      )
    }

    return await runWithTenantDbContext(user.tenantId, async () => {
      const client = await pool.connect()

      try {
        await client.query('BEGIN')

        const runRes = await client.query(
          `SELECT id, dataset, status, inserted_count, updated_count, rolled_back_at, summary_json
           FROM import_runs
           WHERE tenant_id = $1 AND id = $2
           FOR UPDATE`,
          [user.tenantId, runId],
        )

        if (!runRes.rowCount) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { success: false, message: 'Import run not found.' },
            { status: 404 },
          )
        }

        const run = runRes.rows[0]

        if (run.rolled_back_at || run.status === 'rolled_back') {
          await client.query('ROLLBACK')
          return NextResponse.json(
            { success: false, message: 'This import run has already been rolled back.' },
            { status: 400 },
          )
        }

        if (Number(run.updated_count ?? 0) > 0) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            {
              success: false,
              message: 'This import updated existing records. Rollback is disabled because the previous values cannot be safely restored.',
            },
            { status: 409 },
          )
        }

        const dataset = String(run.dataset)
        const summary = (
          run.summary_json && typeof run.summary_json === 'object'
            ? run.summary_json
            : {}
        ) as Record<string, unknown>

        let expectedCount = 0
        let deletedCount = 0

        if (dataset === 'jira_bundle') {
          const allocationIds = readPositiveIds(summary.insertedAllocationIds)
          const employeeIds = readPositiveIds(summary.insertedEmployeeIds)
          const projectIds = readPositiveIds(summary.insertedProjectIds)

          expectedCount = allocationIds.length + employeeIds.length + projectIds.length

          if (allocationIds.length > 0) {
            const result = await client.query(
              `DELETE FROM allocations
               WHERE tenant_id = $1 AND id = ANY($2::int[])`,
              [user.tenantId, allocationIds],
            )
            deletedCount += result.rowCount ?? 0
          }

          if (employeeIds.length > 0) {
            const result = await client.query(
              `DELETE FROM employees e
               WHERE e.tenant_id = $1
                 AND e.id = ANY($2::int[])
                 AND NOT EXISTS (
                   SELECT 1 FROM allocations a
                   WHERE a.tenant_id = e.tenant_id AND a.employee_id = e.id
                 )`,
              [user.tenantId, employeeIds],
            )
            deletedCount += result.rowCount ?? 0
          }

          if (projectIds.length > 0) {
            const result = await client.query(
              `DELETE FROM projects p
               WHERE p.tenant_id = $1
                 AND p.id = ANY($2::int[])
                 AND NOT EXISTS (
                   SELECT 1 FROM allocations a
                   WHERE a.tenant_id = p.tenant_id AND a.project_id = p.id
                 )`,
              [user.tenantId, projectIds],
            )
            deletedCount += result.rowCount ?? 0
          }
        } else {
          const insertedIds = readPositiveIds(summary.insertedIds)
          expectedCount = insertedIds.length

          if (dataset === 'allocations' && insertedIds.length > 0) {
            const result = await client.query(
              `DELETE FROM allocations
               WHERE tenant_id = $1 AND id = ANY($2::int[])`,
              [user.tenantId, insertedIds],
            )
            deletedCount = result.rowCount ?? 0
          } else if (dataset === 'projects' && insertedIds.length > 0) {
            const result = await client.query(
              `DELETE FROM projects p
               WHERE p.tenant_id = $1
                 AND p.id = ANY($2::int[])
                 AND NOT EXISTS (
                   SELECT 1 FROM allocations a
                   WHERE a.tenant_id = p.tenant_id AND a.project_id = p.id
                 )`,
              [user.tenantId, insertedIds],
            )
            deletedCount = result.rowCount ?? 0
          } else if (dataset === 'employees' && insertedIds.length > 0) {
            const result = await client.query(
              `DELETE FROM employees e
               WHERE e.tenant_id = $1
                 AND e.id = ANY($2::int[])
                 AND NOT EXISTS (
                   SELECT 1 FROM allocations a
                   WHERE a.tenant_id = e.tenant_id AND a.employee_id = e.id
                 )`,
              [user.tenantId, insertedIds],
            )
            deletedCount = result.rowCount ?? 0
          } else {
            await client.query('ROLLBACK')
            return NextResponse.json(
              { success: false, message: 'This import run has no supported inserted records to roll back.' },
              { status: 409 },
            )
          }
        }

        if (expectedCount <= 0 || deletedCount !== expectedCount) {
          await client.query('ROLLBACK')
          return NextResponse.json(
            {
              success: false,
              message: 'Rollback was cancelled because some imported records are now in use or could not be safely removed. No records were deleted.',
            },
            { status: 409 },
          )
        }

        // Use safe UPDATE that gracefully handles missing rolled_back_at column
        // (column is added by migration 202612030001; if not yet applied, omit it)
        const rbColRes = await client.query(
          `SELECT EXISTS (
             SELECT FROM information_schema.columns
             WHERE table_schema = 'public'
               AND table_name = 'import_runs'
               AND column_name = 'rolled_back_at'
           ) AS has_col`,
        )
        const hasRbCol: boolean = rbColRes.rows[0]?.has_col === true

        await client.query(
          hasRbCol
            ? `UPDATE import_runs SET status = 'rolled_back', rolled_back_at = NOW() WHERE tenant_id = $1 AND id = $2`
            : `UPDATE import_runs SET status = 'rolled_back' WHERE tenant_id = $1 AND id = $2`,
          [user.tenantId, runId],
        )

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'import.rolled_back',
          entityType: 'import_run',
          entityId: runId,
          metadata: { dataset, deletedCount },
        })

        await client.query('COMMIT')

        return NextResponse.json({
          success: true,
          message: `Import run #${runId} rolled back. ${deletedCount} inserted record(s) removed.`,
          deletedCount,
        })
      } catch {
        await client.query('ROLLBACK').catch(() => undefined)
        console.error('Import rollback failed.')
        return NextResponse.json(
          { success: false, message: 'Failed to roll back import run.' },
          { status: 500 },
        )
      } finally {
        client.release()
      }
    })
  })
}
