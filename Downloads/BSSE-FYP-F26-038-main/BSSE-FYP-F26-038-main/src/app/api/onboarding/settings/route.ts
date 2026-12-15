
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool, runWithTenantDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { onboardingOptions as o } from '@/lib/onboarding-options'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

const oneOf = (list: readonly string[]) =>
  z.string().refine(v => list.includes(v), 'Invalid option')

const schema = z.object({
  companyName: z.string().trim().min(2).max(150),
  industry: z.string().trim().max(120),
  companyDescription: z.string().trim().max(1000),
  website: z.string().trim().max(255).refine(
    v => !v || /^https?:\/\//i.test(v),
    'Enter a valid website URL',
  ),
  contactEmail: z.string().trim().max(254).refine(
    v => !v || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
    'Enter a valid contact email',
  ),
  contactPhone: z.string().trim().max(40),
  logoUrl: z.string().trim().max(2048).refine(
    v => !v || /^https?:\/\//i.test(v),
    'Enter a valid logo URL',
  ),
  companySize: oneOf(o.companySizes.map(s => s.label)),
  country: oneOf(o.countries),
  teamSize: z.number().int().min(1).max(100000),
  location: oneOf(o.locations),
  currency: oneOf(o.currencies),
  workWeek: oneOf(o.workWeeks),
  hoursPerDay: z.number().min(1).max(24),
  timezone: oneOf(o.timezones),
  threshold: oneOf(o.thresholds),
  onboardingCompleted: z.boolean(),
}).partial().strict()

const columns: Record<string, string> = {
  companySize: 'company_size',
  country: 'country',
  teamSize: 'team_size',
  location: 'location',
  currency: 'currency',
  industry: 'industry',
  companyDescription: 'company_description',
  website: 'website',
  contactEmail: 'contact_email',
  contactPhone: 'contact_phone',
  logoUrl: 'logo_url',
  workWeek: 'work_week',
  hoursPerDay: 'hours_per_day',
  timezone: 'timezone',
  threshold: 'capacity_threshold',
  onboardingCompleted: 'onboarding_completed',
}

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

    try {
      return await runWithTenantDbContext(user.tenantId, async () => {
        const { rows } = await pool.query(
          `SELECT t.name, t.slug, s.company_size, s.country, s.team_size,
                  s.location, s.currency, s.work_week, s.hours_per_day,
                  s.timezone, s.capacity_threshold, s.onboarding_completed,
                  s.industry, s.company_description, s.website,
                  s.contact_email, s.contact_phone, s.logo_url
           FROM tenants t
           LEFT JOIN tenant_settings s ON s.tenant_id = t.id
           WHERE t.id = $1`,
          [user.tenantId],
        )

        const r = rows[0]

        if (!r) {
          return NextResponse.json(
            { message: 'Workspace not found' },
            { status: 404 },
          )
        }

        const d = o.defaults

        return NextResponse.json(
          {
            success: true,
            settings: {
              companyName: r.name,
              workspaceSlug: r.slug ?? null,
              companySize: r.company_size ?? d.companySize,
              country: r.country ?? d.country,
              teamSize:
                r.team_size ??
                o.companySizes.find(
                  s => s.label === (r.company_size ?? d.companySize),
                )?.teamSize ??
                40,
              location: r.location ?? d.location,
              currency: r.currency ?? d.currency,
              workWeek: r.work_week ?? d.workWeek,
              hoursPerDay:
                r.hours_per_day != null
                  ? Number(r.hours_per_day)
                  : d.hoursPerDay,
              timezone: r.timezone ?? d.timezone,
              threshold: r.capacity_threshold ?? d.threshold,
              onboardingCompleted: r.onboarding_completed ?? false,
              industry: r.industry ?? '',
              companyDescription: r.company_description ?? '',
              website: r.website ?? '',
              contactEmail: r.contact_email ?? '',
              contactPhone: r.contact_phone ?? '',
              logoUrl: r.logo_url ?? '',
            },
          },
          { headers: { 'Cache-Control': 'no-store' } },
        )
      })
    } catch (error) {
      unstable_rethrow(error)
      console.error('Onboarding settings GET error:', error)

      return NextResponse.json(
        { message: 'Failed to load settings' },
        { status: 500 },
      )
    }
  })
}

export async function PUT(request: NextRequest) {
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

    let body: unknown

    try {
      body = await request.json()
    } catch {
      return NextResponse.json(
        { message: 'Invalid JSON body' },
        { status: 400 },
      )
    }

    const parsed = schema.safeParse(body)

    if (!parsed.success) {
      return NextResponse.json(
        { message: 'Invalid settings', errors: parsed.error.flatten() },
        { status: 400 },
      )
    }

    const { companyName, ...rest } = parsed.data
    const keys = Object.keys(rest) as (keyof typeof rest)[]

    return runWithTenantDbContext(user.tenantId, async () => {
      const client = await pool.connect()

      try {
        await client.query('BEGIN')

        // Explicitly establish tenant context on this transaction connection.
        await client.query(
          `SELECT
             set_config('app.tenant_id', $1, true),
             set_config('app.auth_lookup', 'false', true),
             set_config('app.tenant_create', 'false', true)`,
          [String(user.tenantId)],
        )

        const before = await client.query(
          `SELECT t.name, s.company_size, s.country, s.team_size,
                  s.location, s.currency, s.work_week, s.hours_per_day,
                  s.timezone, s.capacity_threshold, s.industry,
                  s.company_description, s.website, s.contact_email,
                  s.contact_phone, s.logo_url
           FROM tenants t
           LEFT JOIN tenant_settings s ON s.tenant_id = t.id
           WHERE t.id = $1`,
          [user.tenantId],
        )

        if (!before.rowCount) {
          await client.query('ROLLBACK')

          return NextResponse.json(
            { message: 'Workspace not found' },
            { status: 404 },
          )
        }

        if (companyName !== undefined) {
          await client.query(
            'UPDATE tenants SET name = $1 WHERE id = $2',
            [companyName, user.tenantId],
          )
        }

        if (keys.length) {
          const cols = keys.map(k => columns[k])
          const params = [user.tenantId, ...keys.map(k => rest[k])]

          await client.query(
            `INSERT INTO tenant_settings (tenant_id, ${cols.join(', ')})
             VALUES ($1, ${cols.map((_, i) => `$${i + 2}`).join(', ')})
             ON CONFLICT (tenant_id)
             DO UPDATE SET ${cols.map(c => `${c} = EXCLUDED.${c}`).join(', ')},
                           updated_at = now()`,
            params,
          )
        }

        const after = await client.query(
          `SELECT t.name, s.company_size, s.country, s.team_size,
                  s.location, s.currency, s.work_week, s.hours_per_day,
                  s.timezone, s.capacity_threshold, s.onboarding_completed,
                  s.industry, s.company_description, s.website,
                  s.contact_email, s.contact_phone, s.logo_url
           FROM tenants t
           LEFT JOIN tenant_settings s ON s.tenant_id = t.id
           WHERE t.id = $1`,
          [user.tenantId],
        )

        await writeAuditEvent(client, {
          tenantId: user.tenantId,
          actorId: user.id,
          action: 'workspace.settings_updated',
          entityType: 'workspace_settings',
          entityId: user.tenantId,
          metadata: {
            before: before.rows[0],
            after: after.rows[0],
          },
        })

        await client.query('COMMIT')

        return NextResponse.json({ success: true })
      } catch (error) {
        unstable_rethrow(error)
        await client.query('ROLLBACK').catch(() => undefined)

        console.error('Onboarding settings PUT error:', error)

        const databaseError =
          error instanceof Error ? error.message : 'Unknown database error'

        const databaseCode =
          typeof error === 'object' &&
          error !== null &&
          'code' in error
            ? String(error.code)
            : undefined

        return NextResponse.json(
          {
            message: 'Failed to save settings',
            ...(process.env.NODE_ENV !== 'production'
              ? {
                  detail: databaseError,
                  ...(databaseCode ? { code: databaseCode } : {}),
                }
              : {}),
          },
          { status: 500 },
        )
      } finally {
        client.release()
      }
    })
  })
}
