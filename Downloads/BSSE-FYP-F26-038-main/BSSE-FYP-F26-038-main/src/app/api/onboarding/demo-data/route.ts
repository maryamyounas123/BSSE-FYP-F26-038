
import { withRequestTenant, getAuthUser, hasSameOrigin } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import type { PoolClient } from 'pg'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { demoPeople, demoProjects, demoSkills } from '@/lib/demo-seed'
import { writeAuditEvent } from '@/lib/audit'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'workspace.manage',
    )
    if (apiAuthorizationError) return apiAuthorizationError

    const user = await getAuthUser(request)
    if (!user) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 },
      )
    }

    return NextResponse.json(
      {
        success: true,
        demo: {
          projects: demoProjects.map((name, index) => ({
            name,
            start_date: '2026-11-02',
            end_date: '2027-06-30',
            budget: String(25000 + index * 2500),
            status: index % 4 === 0 ? 'planning' : 'active',
          })),
          employees: demoPeople.map(
            ([name, role, department, weekly_capacity]) => ({
              name,
              role,
              department,
              weekly_capacity: String(weekly_capacity),
            }),
          ),
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(
      request,
      'workspace.manage',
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

    return runWithTenantDbContext(user.tenantId, async () => {
      let client: PoolClient | null = null

      try {
        client = await pool.connect()
        await client.query('BEGIN')

        await client.query(
          `SELECT
             set_config('app.tenant_id', $1, true),
             set_config('app.auth_lookup', 'false', true),
             set_config('app.tenant_create', 'false', true)`,
          [String(user.tenantId)],
        )

        // Serialize repeat clicks so duplicate checks remain safe.
        await client.query(
          'SELECT pg_advisory_xact_lock($1, $2)',
          [user.tenantId, 20261122],
        )

        const people: Array<{
          id: number
          name: string
          weekly_capacity: number
        }> = []

        for (const [name, role, department, capacity] of demoPeople) {
          const inserted = await client.query(
            `INSERT INTO employees
               (tenant_id, name, role, department, weekly_capacity)
             SELECT $1, $2, $3, $4, $5
             WHERE NOT EXISTS (
               SELECT 1 FROM employees
               WHERE tenant_id = $1
                 AND LOWER(name) = LOWER($2::varchar)
             )
             RETURNING id, name, weekly_capacity`,
            [user.tenantId, name, role, department, capacity],
          )

          const found =
            inserted.rows[0] ??
            (
              await client.query(
                `SELECT id, name, weekly_capacity
                 FROM employees
                 WHERE tenant_id = $1
                   AND LOWER(name) = LOWER($2)
                 LIMIT 1`,
                [user.tenantId, name],
              )
            ).rows[0]

          if (found) {
            people.push({
              id: Number(found.id),
              name: found.name,
              weekly_capacity: Number(found.weekly_capacity),
            })
          }
        }

        const projects: Array<{ id: number; name: string }> = []

        for (let index = 0; index < demoProjects.length; index += 1) {
          const name = demoProjects[index]

          const inserted = await client.query(
            `INSERT INTO projects
               (tenant_id, name, start_date, end_date, budget, status)
             SELECT $1, $2,
                    date_trunc('week', CURRENT_DATE)::date,
                    (date_trunc('week', CURRENT_DATE)::date + 240),
                    $3, $4
             WHERE NOT EXISTS (
               SELECT 1 FROM projects
               WHERE tenant_id = $1
                 AND LOWER(name) = LOWER($2::varchar)
             )
             RETURNING id, name`,
            [
              user.tenantId,
              name,
              25000 + index * 2500,
              index % 4 === 0 ? 'planning' : 'active',
            ],
          )

          const found =
            inserted.rows[0] ??
            (
              await client.query(
                `SELECT id, name FROM projects
                 WHERE tenant_id = $1 AND name = $2
                 LIMIT 1`,
                [user.tenantId, name],
              )
            ).rows[0]

          if (found) {
            projects.push({
              id: Number(found.id),
              name: found.name,
            })
          }
        }

        const skillIds = new Map<string, number>()

        for (const skillName of demoSkills) {
          const skill = await client.query(
            `INSERT INTO skills (name)
             VALUES ($1)
             ON CONFLICT (name)
             DO UPDATE SET name = EXCLUDED.name
             RETURNING id`,
            [skillName],
          )

          skillIds.set(skillName, Number(skill.rows[0].id))
        }

        for (let index = 0; index < people.length; index += 1) {
          const employee = people[index]
          const skill = demoSkills[index % demoSkills.length]

          await client.query(
            `INSERT INTO employee_skills
               (employee_id, skill_id, level)
             VALUES ($1, $2, $3)
             ON CONFLICT (employee_id, skill_id) DO NOTHING`,
            [
              employee.id,
              skillIds.get(skill),
              index % 3 === 0
                ? 'Advanced'
                : index % 3 === 1
                  ? 'Intermediate'
                  : 'Working',
            ],
          )
        }

        const weekRows = await client.query(
          `SELECT to_char(
             (date_trunc('week', CURRENT_DATE)::date + (n * 7))::timestamp,
             'YYYY-MM-DD'
           ) AS week_start
           FROM generate_series(0, 7) AS n
           ORDER BY n`,
        )

        const weeks = weekRows.rows.map((row) => String(row.week_start))

        const planned: Array<{
          employee_id: number
          project_id: number
          week_start: string
          allocation_hours: number
        }> = []

        for (
          let personIndex = 0;
          personIndex < people.length;
          personIndex += 1
        ) {
          const person = people[personIndex]
          const primary = projects[personIndex % projects.length]
          const secondary = projects[(personIndex + 7) % projects.length]

          for (let weekIndex = 0; weekIndex < weeks.length; weekIndex += 1) {
            const firstRatio =
              personIndex === 0 && weekIndex === 2 ? 0.60 : 0.45

            const secondRatio =
              personIndex === 0 && weekIndex === 2
                ? 0.60
                : personIndex === 1 && weekIndex === 3
                  ? 0.50
                  : 0.35

            planned.push({
              employee_id: person.id,
              project_id: primary.id,
              week_start: weeks[weekIndex],
              allocation_hours:
                Math.round(person.weekly_capacity * firstRatio * 100) / 100,
            })

            planned.push({
              employee_id: person.id,
              project_id: secondary.id,
              week_start: weeks[weekIndex],
              allocation_hours:
                Math.round(person.weekly_capacity * secondRatio * 100) / 100,
            })
          }
        }

        const allocationJson = JSON.stringify(planned)

        const allocations = await client.query(
          `INSERT INTO allocations
             (tenant_id, employee_id, project_id, week_start, allocation_hours)
           SELECT $1, seed.employee_id, seed.project_id,
                  seed.week_start::date, seed.allocation_hours
           FROM jsonb_to_recordset($2::jsonb) AS seed(
             employee_id integer,
             project_id integer,
             week_start text,
             allocation_hours numeric
           )
           WHERE NOT EXISTS (
             SELECT 1 FROM allocations a
             WHERE a.tenant_id = $1
               AND a.employee_id = seed.employee_id
               AND a.project_id = seed.project_id
               AND a.week_start = seed.week_start::date
           )`,
          [user.tenantId, allocationJson],
        )

        const leaveStart = weeks[1]

        await client.query(
          `INSERT INTO leaves
             (tenant_id, employee_id, start_date, end_date, status,
              hours_per_day, type, reason)
           SELECT $1, e.id, $2::date, ($2::date + 1),
                  'approved', 8, 'Annual', 'Demo approved leave'
           FROM employees e
           WHERE e.tenant_id = $1
             AND e.name IN ('Ayesha Malik', 'Hamza Iqbal')
             AND NOT EXISTS (
               SELECT 1 FROM leaves l
               WHERE l.tenant_id = $1
                 AND l.employee_id = e.id
                 AND l.reason = 'Demo approved leave'
             )`,
          [user.tenantId, leaveStart],
        )

        await client.query(
          `INSERT INTO leaves
             (tenant_id, employee_id, start_date, end_date, status,
              hours_per_day, type, reason)
           SELECT $1, e.id, ($2::date + 7), ($2::date + 7),
                  'pending', 8, 'Casual', 'Demo pending leave'
           FROM employees e
           WHERE e.tenant_id = $1
             AND e.name = 'Zara Noor'
             AND NOT EXISTS (
               SELECT 1 FROM leaves l
               WHERE l.tenant_id = $1
                 AND l.employee_id = e.id
                 AND l.reason = 'Demo pending leave'
             )`,
          [user.tenantId, leaveStart],
        )

        await client.query(
          `INSERT INTO holidays
             (tenant_id, holiday_date, name, hours_per_day)
           VALUES
             ($1, ($2::date + 14), 'Demo workspace holiday', 8),
             ($1, ($2::date + 35), 'Demo planning day', 8)
           ON CONFLICT (tenant_id, holiday_date) DO NOTHING`,
          [user.tenantId, weeks[0]],
        )

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'workspace.demo_data_loaded',
          entityType: 'workspace',
          entityId: user.tenantId,
          metadata: {
            people: people.length,
            projects: projects.length,
            weeks: weeks.length,
            allocationsInserted: allocations.rowCount ?? 0,
          },
        })

        await client.query('COMMIT')

        return NextResponse.json(
          {
            success: true,
            message: 'Demo dataset added to this workspace.',
            counts: {
              people: people.length,
              projects: projects.length,
              allocations: allocations.rowCount ?? 0,
              weeks: weeks.length,
            },
          },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      } catch (error) {
        unstable_rethrow(error)

        if (client) {
          await client.query('ROLLBACK').catch(() => undefined)
        }

        console.error('Demo data seed error:', error)

        return NextResponse.json(
          { message: 'Failed to load demo data' },
          { status: 500 },
        )
      } finally {
        client?.release()
      }
    })
  })
}
