import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { pool } from '@/lib/db'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const querySchema = z.object({
  entity_type: z.string().trim().min(1).max(100).optional(),
  action: z.string().trim().min(1).max(120).optional(),
  actor: z.string().trim().min(1).max(254).optional(),
  from: z.string().date().optional(),
  to: z.string().date().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
  format: z.enum(['json', 'csv']).default('json'),
}).refine((v) => !v.from || !v.to || v.to >= v.from, { message: 'End date cannot be before start date' })

function csvCell(value: unknown): string {
  const text = value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value)
  return `"${text.replace(/"/g, '""')}"`
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'audit.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
    
    const query = querySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams.entries()))
    if (!query.success) return NextResponse.json({ message: 'Invalid audit filters', errors: query.error.flatten() }, { status: 400 })
    const { entity_type, action, actor, from, to, limit, offset, format } = query.data
    const result = await pool.query(
      `SELECT a.id, a.action, a.entity_type, a.entity_id, a.metadata, a.created_at,
              u.id AS actor_id, u.name AS actor_name, u.email AS actor_email
       FROM audit_events a
       LEFT JOIN users u ON u.id = a.actor_id AND u.tenant_id = a.tenant_id
       WHERE a.tenant_id = $1
         AND ($2::text IS NULL OR a.entity_type = $2)
         AND ($3::text IS NULL OR a.action ILIKE '%' || $3 || '%')
         AND ($4::date IS NULL OR a.created_at::date >= $4::date)
         AND ($5::date IS NULL OR a.created_at::date <= $5::date)
         AND ($6::text IS NULL OR u.name ILIKE '%' || $6 || '%' OR u.email ILIKE '%' || $6 || '%')
       ORDER BY a.created_at DESC, a.id DESC
       LIMIT $7 OFFSET $8`,
      [user.tenantId, entity_type ?? null, action ?? null, from ?? null, to ?? null, actor ?? null, limit, offset],
    )
    if (format === 'csv') {
      const headers = ['id', 'created_at', 'action', 'entity_type', 'entity_id', 'actor_name', 'actor_email', 'metadata']
      const lines = [headers.map(csvCell).join(','), ...result.rows.map((row) => headers.map((key) => csvCell(row[key])).join(','))]
      return new NextResponse(lines.join('\r\n'), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="portfolioiq-audit-log.csv"',
          'Cache-Control': 'no-store',
        },
      })
    }
    return NextResponse.json({ success: true, events: result.rows, count: result.rows.length, limit, offset })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Audit GET error:', error)
    return NextResponse.json({ message: 'Failed to load audit events' }, { status: 500 })
  }

  })
}
