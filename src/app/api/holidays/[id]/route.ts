import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import { getCapacityOverloads, isoDate, lockTenantEmployees, mondayOfDate } from '@/lib/capacity'
import { writeAuditEvent } from '@/lib/audit'
import { z } from 'zod'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
const holidaySchema = z.object({
  name: z.string().trim().min(1).max(120),
  holiday_date: z.string().date(),
  hours_per_day: z.number().positive().max(24),
}).strict()

type RouteContext = { params: Promise<{ id: string }> }

function isUniqueViolation(error: unknown): boolean {
  return !!error && typeof error === 'object' && 'code' in error && error.code === '23505'
}

function parseId(value: string): number | null {
  const id = Number(value)
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'holidays.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  

  const id = parseId((await params).id)
  if (!id) return NextResponse.json({ message: 'Invalid holiday ID' }, { status: 400 })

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
    const existing = await client.query(
      `SELECT holiday_date FROM holidays
       WHERE id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [id, user.tenantId],
    )
    if (existing.rowCount === 0) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Holiday not found' }, { status: 404 })
    }
    const employeeIds = await lockTenantEmployees(client, user.tenantId)
    const result = await client.query(
      `UPDATE holidays
       SET name = $1, holiday_date = $2, hours_per_day = $3
       WHERE id = $4 AND tenant_id = $5
       RETURNING id, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date, hours_per_day`,
      [name, holiday_date, hours_per_day, id, user.tenantId],
    )
    const affectedWeeks = Array.from(new Set([
      mondayOfDate(isoDate(existing.rows[0].holiday_date)),
      mondayOfDate(holiday_date),
    ]))
    const capacityOverloads = await getCapacityOverloads(
      client,
      user.tenantId,
      affectedWeeks,
      employeeIds,
    )
    await writeAuditEvent(client, {
      tenantId: user.tenantId, actorId: user.id, action: 'holiday.updated',
      entityType: 'holiday', entityId: id,
      metadata: {
        previous_holiday_date: isoDate(existing.rows[0].holiday_date),
        name, holiday_date, hours_per_day,
      },
    })
    await client.query('COMMIT')
    return NextResponse.json({ success: true, holiday: result.rows[0], capacity_overloads: capacityOverloads })
  } catch (error) {
    unstable_rethrow(error)
    await client.query('ROLLBACK')
    if (isUniqueViolation(error)) {
      return NextResponse.json({ message: 'A holiday already exists for this date' }, { status: 409 })
    }
    console.error('Holidays PATCH error:', error)
    return NextResponse.json({ message: 'Failed to update holiday' }, { status: 500 })
  } finally {
    client.release()
  }

  })
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'holidays.manage');
    if (apiAuthorizationError) return apiAuthorizationError;

  if (!hasSameOrigin(request)) return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  

  const id = parseId((await params).id)
  if (!id) return NextResponse.json({ message: 'Invalid holiday ID' }, { status: 400 })

  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const existing = await client.query(
      `SELECT holiday_date FROM holidays
       WHERE id = $1 AND tenant_id = $2
       FOR UPDATE`,
      [id, user.tenantId],
    )
    if (existing.rowCount === 0) {
      await client.query('ROLLBACK')
      return NextResponse.json({ message: 'Holiday not found' }, { status: 404 })
    }
    const employeeIds = await lockTenantEmployees(client, user.tenantId)
    const deleted = await client.query(
      `DELETE FROM holidays
       WHERE id = $1 AND tenant_id = $2
       RETURNING id, name, TO_CHAR(holiday_date, 'YYYY-MM-DD') AS holiday_date`,
      [id, user.tenantId],
    )
    const capacityOverloads = await getCapacityOverloads(
      client,
      user.tenantId,
      [mondayOfDate(isoDate(existing.rows[0].holiday_date))],
      employeeIds,
    )
    await writeAuditEvent(client, {
      tenantId: user.tenantId, actorId: user.id, action: 'holiday.deleted',
      entityType: 'holiday', entityId: deleted.rows[0].id,
      metadata: { name: deleted.rows[0].name, holiday_date: deleted.rows[0].holiday_date },
    })
    await client.query('COMMIT')
    return NextResponse.json({ success: true, message: 'Holiday deleted', capacity_overloads: capacityOverloads })
  } catch (error) {
    unstable_rethrow(error)
    await client.query('ROLLBACK')
    console.error('Holidays DELETE error:', error)
    return NextResponse.json({ message: 'Failed to delete holiday' }, { status: 500 })
  } finally {
    client.release()
  }

  })
}
