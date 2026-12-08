import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { getCapacityOverloads, lockTenantEmployees, mondayOfDate } from '@/lib/capacity'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const holidaySchema = z.object({
  name: z.string().trim().min(1).max(120),
  holiday_date: z.string().date(),
  hours_per_day: z.number().positive().max(24),
}).strict()

function isUniqueViolation(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === '23505'
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'leave.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  try {
    const user = await getAuthUser(request)
    if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })

    const result = await pool.query(
      `SELECT id, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, hours_per_day
       FROM holidays
       WHERE tenant_id = $1
       ORDER BY holiday_date, name`,
      [user.tenantId],
    )
    return NextResponse.json({ success: true, holidays: result.rows })
  } catch (error) {
    unstable_rethrow(error)
    console.error('Holidays GET error:', error)
    return NextResponse.json({ message: 'Failed to load holidays' }, { status: 500 })
  }

  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'holidays.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ message: 'Invalid JSON body' }, { status: 400 })
  }
  const validation = holidaySchema.safeParse(body)
  if (!validation.success) {
    return NextResponse.json(
      { message: 'Invalid holiday data', errors: validation.error.flatten() },
      { status: 400 },
    )
  }

  const client = await pool.connect()
  try {
    const { name, holiday_date, hours_per_day } = validation.data
    await client.query('BEGIN')
    const employeeIds = await lockTenantEmployees(client, user.tenantId)
    const result = await client.query(
      `INSERT INTO holidays (tenant_id, name, holiday_date, hours_per_day)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, hours_per_day`,
      [user.tenantId, name, holiday_date, hours_per_day],
    )
    const capacityOverloads = await getCapacityOverloads(
      client,
      user.tenantId,
      [mondayOfDate(holiday_date)],
      employeeIds,
    )
    await writeAuditEvent(client, {
      tenantId: user.tenantId, actorId: user.id, action: 'holiday.created',
      entityType: 'holiday', entityId: result.rows[0].id,
      metadata: { name, holiday_date, hours_per_day },
    })
    await client.query('COMMIT')
    return NextResponse.json(
      { success: true, holiday: result.rows[0], capacity_overloads: capacityOverloads },
      { status: 201 },
    )
  } catch (error) {
    unstable_rethrow(error)
    await client.query('ROLLBACK')
    if (isUniqueViolation(error)) {
      return NextResponse.json({ message: 'A holiday already exists for this date' }, { status: 409 })
    }
    console.error('Holidays POST error:', error)
    return NextResponse.json({ message: 'Failed to create holiday' }, { status: 500 })
  } finally {
    client.release()
  }

  })
}
