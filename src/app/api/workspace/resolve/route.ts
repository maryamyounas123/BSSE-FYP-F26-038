import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { pool, runWithAuthLookup, runWithTenantDbContext } from '@/lib/db'

const querySchema = z.object({ slug: z.string().trim().min(1).max(180) })

export async function GET(request: NextRequest) {
  const parsed = querySchema.safeParse({ slug: request.nextUrl.searchParams.get('slug') ?? '' })
  if (!parsed.success) return NextResponse.json({ message: 'Workspace link is invalid' }, { status: 400 })

  try {
    const lookup = await runWithAuthLookup(() => pool.query(
      `SELECT id, name, slug FROM tenants WHERE slug = $1 LIMIT 1`, [parsed.data.slug],
    ))
    if (!lookup.rowCount) return NextResponse.json({ message: 'Workspace not found' }, { status: 404 })

    const tenant = lookup.rows[0]
    const stats = await runWithTenantDbContext(Number(tenant.id), async () => {
      const [projects, people, capacity, settings, customRoles] = await Promise.all([
        pool.query(`SELECT COUNT(*)::integer AS count FROM projects WHERE tenant_id = $1 AND LOWER(COALESCE(status, 'planning')) = 'active'`, [tenant.id]),
        pool.query(`SELECT COUNT(*)::integer AS count FROM employees WHERE tenant_id = $1`, [tenant.id]),
        pool.query(
          `SELECT
             COALESCE((SELECT SUM(weekly_capacity) FROM employees WHERE tenant_id = $1), 0)::numeric AS capacity,
             COALESCE((SELECT SUM(allocation_hours) FROM allocations WHERE tenant_id = $1 AND week_start = date_trunc('week', CURRENT_DATE)::date), 0)::numeric AS booked`,
          [tenant.id],
        ),
        pool.query(`SELECT capacity_threshold, logo_url, industry, company_description FROM tenant_settings WHERE tenant_id = $1`, [tenant.id]),
        pool.query(`SELECT name FROM workspace_custom_roles WHERE tenant_id = $1 AND is_active = TRUE ORDER BY name`, [tenant.id]),
      ])
      const totalCapacity = Number(capacity.rows[0].capacity)
      const booked = Number(capacity.rows[0].booked)
      const utilization = totalCapacity > 0 ? Math.round((booked / totalCapacity) * 100) : null
      const thresholdText = String(settings.rows[0]?.capacity_threshold ?? '90% healthy')
      const threshold = Number(thresholdText.match(/\d+/)?.[0] ?? 90)
      const planConfidence = utilization === null
        ? 'Not enough data'
        : utilization > 100
          ? 'At risk'
          : utilization >= threshold
            ? 'Needs attention'
            : 'On track'
      return {
        activeProjects: Number(projects.rows[0].count),
        teamMembers: Number(people.rows[0].count),
        utilization,
        planConfidence,
        logoUrl: settings.rows[0]?.logo_url ?? null,
        industry: settings.rows[0]?.industry ?? null,
        companyDescription: settings.rows[0]?.company_description ?? null,
        customRoles: customRoles.rows.map((row) => row.name),
      }
    })

    return NextResponse.json({ success: true, workspace: { name: tenant.name, slug: tenant.slug, ...stats } })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Workspace resolve error:', error)
    return NextResponse.json({ message: 'Unable to load workspace' }, { status: 500 })
  }
}
