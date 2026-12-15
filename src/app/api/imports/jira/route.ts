
import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { runJiraSync } from '@/lib/ingestion'
import { encryptSecret, decryptSecret } from '@/lib/crypto'
import { z } from 'zod'

const MAX_REQUEST_BYTES = 16 * 1024

const jiraActionSchema = z.object({
  action: z.enum(['save_and_test', 'sync', 'demo_sync']),
  base_url: z.string().url().max(512).optional(),
  user_email: z.string().email().max(254).optional(),
  api_token: z.string().min(1).max(4096).optional(),
  project_keys: z.string().max(500).optional(),
  default_weekly_hours: z.number().finite().min(1).max(40).optional(),
}).strict()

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

  if (
    parsed.username ||
    parsed.password ||
    parsed.port ||
    (parsed.pathname !== '' && parsed.pathname !== '/') ||
    parsed.search ||
    parsed.hash
  ) {
    throw new Error('Jira Base URL must contain only the Atlassian Cloud hostname.')
  }

  return `https://${host}`
}

function normalizeProjectKeys(value?: string): string {
  if (!value?.trim()) return ''

  const keys = value.split(',').map((key) => key.trim().toUpperCase())

  if (
    keys.length > 20 ||
    keys.some((key) => !/^[A-Z][A-Z0-9_]{0,9}$/.test(key)) ||
    new Set(keys).size !== keys.length
  ) {
    throw new Error('Project keys must be unique, valid Jira keys, with a maximum of 20 keys.')
  }

  return keys.join(',')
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

    try {
      const contentLength = Number(request.headers.get('content-length') ?? 0)
      if (contentLength > MAX_REQUEST_BYTES) {
        return NextResponse.json(
          { success: false, message: 'Jira request payload is too large.' },
          { status: 413 },
        )
      }

      const rawBody = await request.text()
      if (new TextEncoder().encode(rawBody).byteLength > MAX_REQUEST_BYTES) {
        return NextResponse.json(
          { success: false, message: 'Jira request payload is too large.' },
          { status: 413 },
        )
      }

      let body: unknown
      try {
        body = JSON.parse(rawBody)
      } catch {
        return NextResponse.json(
          { success: false, message: 'Invalid JSON request body.' },
          { status: 400 },
        )
      }

      const parsed = jiraActionSchema.safeParse(body)
      if (!parsed.success) {
        return NextResponse.json(
          { success: false, message: 'Invalid Jira request payload.', errors: parsed.error.flatten() },
          { status: 400 },
        )
      }

      const {
        action,
        base_url,
        user_email,
        api_token,
        project_keys,
        default_weekly_hours,
      } = parsed.data

      let normalizedProjectKeys: string
      try {
        normalizedProjectKeys = normalizeProjectKeys(project_keys)
      } catch (error) {
        return NextResponse.json(
          {
            success: false,
            message: error instanceof Error ? error.message : 'Invalid Jira project keys.',
          },
          { status: 400 },
        )
      }

      if (
        action === 'demo_sync' &&
        process.env.NODE_ENV === 'production' &&
        process.env.ALLOW_DEMO_JIRA_SYNC !== 'true'
      ) {
        return NextResponse.json(
          { success: false, message: 'Demo Jira sync is disabled in production.' },
          { status: 403 },
        )
      }

      if (action === 'save_and_test') {
        if (!base_url || !user_email) {
          return NextResponse.json(
            { success: false, message: 'Jira Base URL and Email are required.' },
            { status: 400 },
          )
        }

        let cleanUrl: string
        try {
          cleanUrl = validateJiraCloudUrl(base_url)
        } catch (error) {
          return NextResponse.json(
            {
              success: false,
              message: error instanceof Error ? error.message : 'Invalid Jira URL.',
            },
            { status: 400 },
          )
        }

        const existing = await pool.query(
          `SELECT api_token FROM jira_connections WHERE tenant_id = $1`,
          [user.tenantId],
        )

        const storedEncrypted = existing.rows[0]?.api_token as string | undefined
        const effectiveToken = api_token || (storedEncrypted ? decryptSecret(storedEncrypted) : '')

        if (!effectiveToken) {
          return NextResponse.json(
            { success: false, message: 'Jira API Token is required.' },
            { status: 400 },
          )
        }

        const authHeader = 'Basic ' + Buffer.from(`${user_email}:${effectiveToken}`).toString('base64')

        const testResp = await fetch(`${cleanUrl}/rest/api/3/myself`, {
          headers: { Authorization: authHeader, Accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
        })

        if (!testResp.ok) {
          return NextResponse.json(
            {
              success: false,
              message: `Jira connection failed (HTTP ${testResp.status}). Check Base URL, Email, and API Token.`,
            },
            { status: 400 },
          )
        }

        const profile = await testResp.json()
        const encryptedToken = encryptSecret(effectiveToken)

        await pool.query(
          `INSERT INTO jira_connections
            (tenant_id, base_url, user_email, api_token, project_keys, default_weekly_hours, last_tested_at, updated_by, updated_at)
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
          [
            user.tenantId,
            cleanUrl,
            user_email,
            encryptedToken,
            normalizedProjectKeys,
            default_weekly_hours ?? 16,
            user.id,
          ],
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
    } catch {
      console.error('Jira integration request failed.')
      return NextResponse.json(
        { success: false, message: 'Jira request failed. Check the connection and try again.' },
        { status: 502 },
      )
    }
  })
}
