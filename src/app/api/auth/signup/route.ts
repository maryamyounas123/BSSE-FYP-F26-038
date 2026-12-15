
import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import type { PoolClient } from 'pg'
import { createPasswordHash, hasSameOrigin } from '@/lib/auth'
import { pool, runWithPublicDbContext } from '@/lib/db'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'

const signupSchema = z.object({
  companyName: z.string().trim().min(2).max(150),
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email().max(254),
  password: z.string().min(12).max(1024),
}).strict()

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === '23505'
  )
}

export async function POST(request: NextRequest) {
  return runWithPublicDbContext(async () => {
    return withRequestTenant(request, async () => {
      if (!hasSameOrigin(request)) {
        return NextResponse.json(
          { message: 'Invalid request origin' },
          { status: 403 },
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

      const validation = signupSchema.safeParse(body)

      if (!validation.success) {
        return NextResponse.json(
          { message: 'Enter valid workspace and account details' },
          { status: 400 },
        )
      }

      const { companyName, name, email, password } = validation.data
      let client: PoolClient | null = null

      try {
        client = await pool.connect()
        await client.query('BEGIN')

        await client.query(
          `SELECT
             set_config('app.tenant_create', 'true', true),
             set_config('app.auth_lookup', 'false', true),
             set_config('app.tenant_id', '', true)`,
        )

        const tenantResult = await client.query(
          'INSERT INTO tenants (name) VALUES ($1) RETURNING id, name',
          [companyName],
        )

        const tenant = tenantResult.rows[0]
        const tenantId = Number(tenant.id)

        if (!Number.isSafeInteger(tenantId) || tenantId <= 0) {
          throw new Error('Invalid tenant ID returned during signup')
        }

        const slugBase = companyName
          .toLowerCase()
          .normalize('NFKD')
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '')
          .slice(0, 150) || 'workspace'

        const slug = `${slugBase}-${tenantId}`

        await client.query(
          `SELECT
             set_config('app.tenant_id', $1, true),
             set_config('app.tenant_create', 'false', true),
             set_config('app.auth_lookup', 'false', true)`,
          [String(tenantId)],
        )

        await client.query(
          'UPDATE tenants SET slug = $1 WHERE id = $2',
          [slug, tenantId],
        )

        const passwordHash = await createPasswordHash(password)

        const adminResult = await client.query(
          `INSERT INTO users
           (tenant_id, name, email, password_hash, role, status)
           VALUES ($1, $2, LOWER($3), $4, 'Admin', 'Active')
           RETURNING id`,
          [tenantId, name, email, passwordHash],
        )

        const adminId = Number(adminResult.rows[0].id)

        await writeAuditEvent(client, {
          tenantId,
          actorId: adminId,
          action: 'workspace.created',
          entityType: 'workspace',
          entityId: tenantId,
          metadata: { companyName },
        })

        await client.query('COMMIT')

        return NextResponse.json(
          {
            success: true,
            message: 'Account created successfully. Please log in.',
            workspaceSlug: slug,
          },
          {
            status: 201,
            headers: { 'Cache-Control': 'no-store' },
          },
        )
      } catch (error) {
        if (client) {
          await client.query('ROLLBACK').catch(() => undefined)
        }

        if (isUniqueViolation(error)) {
          return NextResponse.json(
            { message: 'An account already uses this email' },
            { status: 409 },
          )
        }

        console.error('Authentication signup error:', error)

        return NextResponse.json(
          { message: 'Unable to create workspace account' },
          { status: 500 },
        )
      } finally {
        client?.release()
      }
    })
  })
}
