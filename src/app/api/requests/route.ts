
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin, isManager } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { calculatePriorityScore } from '@/lib/demand-priority'
import { pool } from '@/lib/db'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const requestSchema = z.object({
  title: z.string().trim().min(2).max(180),
  outcome: z.string().trim().min(2).max(5000),
  business_value: z.enum([
    'High â€” revenue impact',
    'High â€” cost saving',
    'Medium â€” efficiency',
    'Low â€” nice to have',
  ]),
  urgency: z.enum([
    'Start within 2 weeks',
    'Start within 4 weeks',
    'Start within 8 weeks',
    'Next quarter',
  ]),
  skills: z.string().max(1000).default(''),
  target_start: z.string().date().nullable().optional(),
  target_end: z.string().date().nullable().optional(),
  budget_cap: z.number().nonnegative().nullable().optional(),
}).refine(
  (value) =>
    !value.target_start ||
    !value.target_end ||
    value.target_end >= value.target_start,
  {
    message: 'Target end date cannot be before target start date',
    path: ['target_end'],
  },
)

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'requests.view',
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

      const canViewBudget = await hasPermission(user, 'budget.view')
      const canViewAllRequests =
        isManager(user.role) ||
        await hasPermission(user, 'requests.review')

      const result = await pool.query(
        `SELECT
           r.id,
           r.title,
           r.outcome,
           r.business_value,
           r.urgency,
           r.skills,
           TO_CHAR(r.target_start, 'YYYY-MM-DD') AS target_start,
           TO_CHAR(r.target_end, 'YYYY-MM-DD') AS target_end,
           r.budget_cap,
           r.status,
           r.submitted_by,
           u.name AS requested_by,
           r.created_at,
           r.updated_at
         FROM demand_requests r
         JOIN users u
           ON u.id = r.submitted_by
          AND u.tenant_id = r.tenant_id
         WHERE r.tenant_id = $1
           AND ($2::boolean OR r.submitted_by = $3)
         ORDER BY r.created_at DESC`,
        [user.tenantId, canViewAllRequests, user.id],
      )

      const requests = result.rows.map((row) => ({
        ...row,
        id: String(row.id),
        budget_cap: canViewBudget ? row.budget_cap : null,
        priority_score: calculatePriorityScore(
          row.business_value,
          row.urgency,
        ),
      }))

      requests.sort(
        (a, b) =>
          b.priority_score - a.priority_score ||
          new Date(b.created_at).getTime() -
            new Date(a.created_at).getTime(),
      )

      return NextResponse.json({
        success: true,
        requests,
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Requests GET error:', error)

      return NextResponse.json(
        {
          success: false,
          message: 'Failed to load requests',
        },
        { status: 500 },
      )
    }
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'requests.create',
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
        {
          success: false,
          message: 'Invalid JSON body',
        },
        { status: 400 },
      )
    }

    const validation = requestSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid request data',
          errors: validation.error.flatten(),
        },
        { status: 400 },
      )
    }

    const value = validation.data
    const canViewBudget = await hasPermission(user, 'budget.view')

    if (value.budget_cap != null && !canViewBudget) {
      return NextResponse.json(
        {
          success: false,
          message: 'You do not have permission to submit a budget cap',
        },
        { status: 403 },
      )
    }

    const client = await pool.connect()

    try {
      await client.query('BEGIN')

      const result = await client.query(
        `INSERT INTO demand_requests
           (
             tenant_id,
             title,
             outcome,
             business_value,
             urgency,
             skills,
             target_start,
             target_end,
             budget_cap,
             submitted_by
           )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         RETURNING id, status, created_at`,
        [
          user.tenantId,
          value.title,
          value.outcome,
          value.business_value,
          value.urgency,
          value.skills,
          value.target_start ?? null,
          value.target_end ?? null,
          value.budget_cap ?? null,
          user.id,
        ],
      )

      const created = result.rows[0]

      await client.query(
        `INSERT INTO demand_request_history
           (tenant_id, request_id, actor_id, action)
         VALUES ($1, $2, $3, 'submitted')`,
        [user.tenantId, created.id, user.id],
      )

      await client.query('COMMIT')

      return NextResponse.json(
        {
          success: true,
          request: {
            id: String(created.id),
            status: created.status,
            priority_score: calculatePriorityScore(
              value.business_value,
              value.urgency,
            ),
          },
        },
        { status: 201 },
      )
    } catch (error) {
      unstable_rethrow(error)

      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Request create rollback error:', rollbackError)
      })

      console.error('Requests POST error:', error)

      return NextResponse.json(
        {
          success: false,
          message: 'Failed to submit request',
        },
        { status: 500 },
      )
    } finally {
      client.release()
    }
  })
}
