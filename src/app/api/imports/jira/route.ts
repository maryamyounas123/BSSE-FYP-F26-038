import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, setTenantDbContext } from '@/lib/db'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { runJiraSync } from '@/lib/ingestion'
import { encryptSecret, decryptSecret } from '@/lib/crypto'
import { z } from 'zod'

const jiraActionSchema = z.object({
  action: z.enum(['save_and_test', 'sync', 'demo_sync']),
  base_url: z.string().url().optional(),
  user_email: z.string().email().optional(),
  api_token: z.string().min(1).optional(),
  project_keys: z.string().max(500).optional(),
  default_weekly_hours: z.number().min(1).max(40).optional(),
})

function validateJiraCloudUrl(rawUrl: string): string {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    throw new Error('Invalid Jira Base URL format.')
  }

  if (parsed.protocol !== 'https:') {
    throw new Error('Jira Base URL must use HTTPS.')
  }

  const host = parsed.hostname.toLowerCase()
  const isAtlassianCloud =
    host.endsWith('.atlassian.net') &&
    host.length > '.atlassian.net'.length &&
    !host.includes('..')

  if (!isAtlassianCloud) {
    throw new Error('Only Atlassian Cloud (*.atlassian.net) URLs are permitted.')
  }

  if (parsed.username || parsed.password || parsed.port) {
    throw new Error('Jira Base URL must not contain credentials or custom ports.')
  }

  return `${parsed.protocol}//${host}`
}

export async function POST(request: NextRequest) {
  const authError = await authorizeApiRequest(request, 'workspace.manage')
  if (authError) return authError
  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })

  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  setTenantDbContext(user.tenantId)

  try {
    const body = await request.json()
    const parsed = jiraActionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ message: 'Invalid Jira request payload', errors: parsed.error.flatten() }, { status: 400 })
    }

    const { action, base_url, user_email, api_token, project_keys, default_weekly_hours } = parsed.data

    if (action === 'save_and_test') {
      if (!base_url || !user_email) {
        return NextResponse.json({ message: 'Jira Base URL and Email are required.' }, { status: 400 })
      }

      let cleanUrl: string
      try {
        cleanUrl = validateJiraCloudUrl(base_url)
      } catch (err) {
        return NextResponse.json(
          { success: false, message: err instanceof Error ? err.message : 'Invalid Jira URL.' },
          { status: 400 },
        )
      }

      const existing = await pool.query(`SELECT api_token FROM jira_connections WHERE tenant_id = $1`, [user.tenantId])
      const storedEncrypted = existing.rows[0]?.api_token as string | undefined
      const effectiveToken = api_token || (storedEncrypted ? decryptSecret(storedEncrypted) : '')
      if (!effectiveToken) {
        return NextResponse.json({ message: 'Jira API Token is required.' }, { status: 400 })
      }

      const authHeader = 'Basic ' + Buffer.from(`${user_email}:${effectiveToken}`).toString('base64')
      const testResp = await fetch(`${cleanUrl}/rest/api/3/myself`, {
        headers: { Authorization: authHeader, Accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
      })
      if (!testResp.ok) {
        return NextResponse.json(
          { success: false, message: `Jira connection failed (HTTP ${testResp.status}). Check Base URL, Email, and API Token.` },
          { status: 400 },
        )
      }
      const profile = await testResp.json()
      const encryptedToken = encryptSecret(effectiveToken)

      await pool.query(
        `INSERT INTO jira_connections (tenant_id, base_url, user_email, api_token, project_keys, default_weekly_hours, last_tested_at, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), $7, NOW())
         ON CONFLICT (tenant_id) DO UPDATE SET
           base_url = EXCLUDED.base_url,
           user_email = EXCLUDED.user_email,
           api_token = EXCLUDED.api_token,
           project_keys = EXCLUDED.project_keys,
           default_weekly_hours = EXCLUDED.default_weekly_hours,
           last_tested_at = NOW(),
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW()`,
        [user.tenantId, cleanUrl, user_email, encryptedToken, project_keys ?? '', default_weekly_hours ?? 16, user.id],
      )

      return NextResponse.json({
        success: true,
        message: `Connected to Jira as ${profile.displayName || user_email}.`,
      })
    }

    const result = await runJiraSync({
      tenantId: user.tenantId,
      actorId: user.id,
      demoMode: action === 'demo_sync',
    })

    return NextResponse.json({ success: true, result })
  } catch (error) {
    console.error('Jira sync error:', error)
    return NextResponse.json(
      { success: false, message: error instanceof Error ? error.message : 'Jira sync failed.' },
      { status: 500 },
    )
  }
}
