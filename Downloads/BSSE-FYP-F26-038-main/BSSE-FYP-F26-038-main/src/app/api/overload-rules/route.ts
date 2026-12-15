
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const ruleSchema = z.object({
  warning_threshold: z.number().positive().max(300),
  critical_threshold: z.number().positive().max(300),
  consecutive_weeks: z.number().int().min(1).max(12),
  enabled: z.boolean(),
}).strict().refine(
  (value) => value.critical_threshold >= value.warning_threshold,
  {
    message: 'Critical threshold must be at least the warning threshold',
    path: ['critical_threshold'],
  },
)

const DEFAULT_RULES = {
  warning_threshold: 90,
  critical_threshold: 120,
  consecutive_weeks: 1,
  enabled: true,
}

function serializeRule(row: {
  warning_threshold: unknown
  critical_threshold: unknown
  consecutive_weeks: unknown
  enabled: boolean
}) {
  return {
    warning_threshold: Number(row.warning_threshold),
    critical_threshold: Number(row.critical_threshold),
    consecutive_weeks: Number(row.consecutive_weeks),
    enabled: Boolean(row.enabled),
  }
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'capacity.view',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    try {
      const user = await getAuthUser(request)

      if (!user) {
        return NextResponse.json(
          { message: 'Authentication required' },
          { status: 401 },
        )
      }

      return await runWithTenantDbContext(user.tenantId, async () => {
        const result = await pool.query(
          `SELECT warning_threshold, critical_threshold, consecutive_weeks, enabled
           FROM overload_rules
           WHERE tenant_id = $1`,
          [user.tenantId],
        )

        const row = result.rows[0]

        return NextResponse.json({
          success: true,
          rule: row ? serializeRule(row) : DEFAULT_RULES,
        })
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Overload rules GET error:', error)

      return NextResponse.json(
        {
          success: false,
          message: 'Failed to load overload rules',
        },
        { status: 500 },
      )
    }
  })
}

export async function PUT(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'capacity.manage',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    if (!hasSameOrigin(request)) {
      return NextResponse.json(
        { message: 'Invalid request origin' },
        { status: 403 },
      )
    }

    const user = await getAuthUser(request)

    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 },
      )
    }

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { message: 'Invalid JSON body' },
        { status: 400 },
      )
    }

    const validation = ruleSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        {
          message: 'Invalid overload rule',
          errors: validation.error.flatten(),
        },
        { status: 400 },
      )
    }

    try {
      return await runWithTenantDbContext(user.tenantId, async () => {
        const {
          warning_threshold,
          critical_threshold,
          consecutive_weeks,
          enabled,
        } = validation.data

        const client = await pool.connect()

        try {
          await client.query('BEGIN')

          const result = await client.query(
            `INSERT INTO overload_rules
               (tenant_id, warning_threshold, critical_threshold, consecutive_weeks, enabled, updated_by)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (tenant_id) DO UPDATE
             SET warning_threshold = EXCLUDED.warning_threshold,
                 critical_threshold = EXCLUDED.critical_threshold,
                 consecutive_weeks = EXCLUDED.consecutive_weeks,
                 enabled = EXCLUDED.enabled,
                 updated_by = EXCLUDED.updated_by,
                 updated_at = NOW()
             RETURNING warning_threshold, critical_threshold, consecutive_weeks, enabled`,
            [
              user.tenantId,
              warning_threshold,
              critical_threshold,
              consecutive_weeks,
              enabled,
              user.id,
            ],
          )

          const row = result.rows[0]

          await writeAuditEvent(client, {
            tenantId: user.tenantId,
            actorId: user.id,
            action: 'capacity.overload_rules_updated',
            entityType: 'overload_rules',
            entityId: user.tenantId,
            metadata: {
              warning_threshold,
              critical_threshold,
              consecutive_weeks,
              enabled,
            },
          })

          await client.query('COMMIT')

          return NextResponse.json({
            success: true,
            rule: serializeRule(row),
          })
        } catch (error) {
          await client.query('ROLLBACK').catch(() => undefined)
          throw error
        } finally {
          client.release()
        }
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Overload rules PUT error:', error)

      return NextResponse.json(
        {
          success: false,
          message: 'Failed to save overload rules',
        },
        { status: 500 },
      )
    }
  })
}
