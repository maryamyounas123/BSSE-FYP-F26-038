import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool, setTenantDbContext } from '@/lib/db'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

export async function GET(request: NextRequest) {
  const authError = await authorizeApiRequest(request, 'workspace.manage')
  if (authError) return authError

  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  setTenantDbContext(user.tenantId)

  const [runsRes, jiraRes] = await Promise.all([
    pool.query(
      `SELECT r.id, r.source_type, r.dataset, r.mode, r.file_name, r.status,
              r.total_rows, r.inserted_count, r.updated_count, r.failed_count,
              r.errors_json, r.summary_json, r.created_at,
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
    runs: runsRes.rows.map((r) => ({
      ...r,
      id: Number(r.id),
    })),
    jiraConnection: jiraRes.rows[0] ?? null,
  })
}
