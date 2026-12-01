
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { getAssignedProjectIds } from '@/lib/project-access'
import { z } from 'zod'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const projectSchema = z.object({
  name: z.string().trim().min(2).max(150),
  start_date: z.string().date().nullable().optional(),
  end_date: z.string().date().nullable().optional(),
  budget: z.number().nonnegative().nullable().optional(),
  status: z.enum(['planning', 'active', 'completed', 'on-hold']).default('planning'),
}).refine(
  (data) =>
    !data.start_date ||
    !data.end_date ||
    data.end_date >= data.start_date,
  {
    message: 'End date cannot be before start date',
    path: ['end_date'],
  }
)

// GET: Fetch projects
export async function GET(request: NextRequest) {
  const apiAuthorizationError = await authorizeApiRequest(request, 'projects.view')
  if (apiAuthorizationError) return apiAuthorizationError

  try {
    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 }
      )
    }

    const client = await pool.connect()

    try {
      await client.query('BEGIN')

      await client.query(
        "SELECT set_config('app.tenant_id', $1, true)",
        [String(user.tenantId)]
      )

      const assignedProjectIds = await getAssignedProjectIds(user, client)

      const result = await client.query(
        `
        SELECT
          id,
          tenant_id,
          name,
          start_date,
          end_date,
          budget,
          status,
          created_at,
          COALESCE(allocation_totals.allocated_hours, 0) AS allocated_hours,
          COALESCE(allocation_totals.people_count, 0)::int AS people_count
        FROM projects
        LEFT JOIN LATERAL (
          SELECT
            SUM(a.allocation_hours) AS allocated_hours,
            COUNT(DISTINCT a.employee_id) AS people_count
          FROM allocations a
          WHERE a.project_id = projects.id
            AND a.tenant_id = projects.tenant_id
        ) allocation_totals ON TRUE
        WHERE projects.tenant_id = $1
          AND ($2::integer[] IS NULL OR projects.id = ANY($2::integer[]))
        ORDER BY id;
        `,
        [user.tenantId, assignedProjectIds]
      )

      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        count: result.rows.length,
        projects: result.rows,
      })
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Projects GET error:', error)

    return NextResponse.json(
      { success: false, message: 'Failed to fetch projects' },
      { status: 500 }
    )
  }
}

// POST: Create project
export async function POST(request: NextRequest) {
  const apiAuthorizationError = await authorizeApiRequest(request, 'projects.manage')
  if (apiAuthorizationError) return apiAuthorizationError

  if (!hasSameOrigin(request)) {
    return NextResponse.json(
      { message: 'Invalid request origin' },
      { status: 403 }
    )
  }

  try {
    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 }
      )
    }

    const body = await request.json()
    const validation = projectSchema.safeParse(body)

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: 'Invalid project data',
          errors: validation.error.flatten(),
        },
        { status: 400 }
      )
    }

    const { name, start_date, end_date, budget, status } = validation.data

    const client = await pool.connect()

    try {
      await client.query('BEGIN')

      await client.query(
        "SELECT set_config('app.tenant_id', $1, true)",
        [String(user.tenantId)]
      )

      const result = await client.query(
        `
        INSERT INTO projects
          (tenant_id, name, start_date, end_date, budget, status)
        VALUES ($1, $2, $3, $4, $5, $6)
        RETURNING
          id,
          tenant_id,
          name,
          start_date,
          end_date,
          budget,
          status,
          created_at
        `,
        [
          user.tenantId,
          name,
          start_date ?? null,
          end_date ?? null,
          budget ?? null,
          status,
        ]
      )

      const project = result.rows[0]

      await writeAuditEvent(client, {
        tenantId: user.tenantId,
        actorId: user.id,
        action: 'project.created',
        entityType: 'project',
        entityId: project.id,
        metadata: { name, status },
      })

      await client.query('COMMIT')

      return NextResponse.json(
        {
          success: true,
          message: 'Project created successfully',
          project,
        },
        { status: 201 }
      )
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined)
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    unstable_rethrow(error)
    console.error('Projects POST error:', error)

    return NextResponse.json(
      { success: false, message: 'Failed to create project' },
      { status: 500 }
    )
  }
}
