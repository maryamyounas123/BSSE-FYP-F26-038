
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { pool, runWithAuthLookup, runWithTenantDbContext } from '@/lib/db'

const querySchema = z.object({
  slug: z.string().trim().min(1).max(180),
})

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const parsed = querySchema.safeParse({
      slug: request.nextUrl.searchParams.get('slug') ?? '',
    })

    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Workspace link is invalid' },
        { status: 400 },
      )
    }

    try {
      const slug = parsed.data.slug.toLowerCase()

      const lookup = await runWithAuthLookup(() =>
        pool.query(
          `SELECT id, name, slug
           FROM tenants
           WHERE LOWER(slug) = $1
           LIMIT 1`,
          [slug],
        ),
      )

      if (!lookup.rowCount) {
        return NextResponse.json(
          { message: 'Workspace not found' },
          { status: 404 },
        )
      }

      const tenant = lookup.rows[0]
      const tenantId = Number(tenant.id)

      if (!Number.isSafeInteger(tenantId) || tenantId <= 0) {
        return NextResponse.json(
          { message: 'Workspace not found' },
          { status: 404 },
        )
      }

      const branding = await runWithTenantDbContext(
        tenantId,
        async () => {
          const settings = await pool.query(
            `SELECT logo_url, industry, company_description
             FROM tenant_settings
             WHERE tenant_id = $1
             LIMIT 1`,
            [tenantId],
          )

          return {
            logoUrl: settings.rows[0]?.logo_url ?? null,
            industry: settings.rows[0]?.industry ?? null,
            companyDescription:
              settings.rows[0]?.company_description ?? null,
          }
        },
      )

      return NextResponse.json(
        {
          success: true,
          workspace: {
            name: tenant.name,
            slug: tenant.slug,
            ...branding,
          },
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    } catch (error) {
      unstable_rethrow(error)
      console.error('Workspace resolve error:', error)

      return NextResponse.json(
        { message: 'Unable to load workspace' },
        { status: 500 },
      )
    }
  })
}
