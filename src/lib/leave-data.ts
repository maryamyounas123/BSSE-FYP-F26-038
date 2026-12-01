import { isWorkspaceRole, type WorkspaceRole } from '@/lib/roles'
import {
  workingDays,
  type LeaveDuration,
  type LeaveRecord,
  type LeaveStatus,
  type LeaveType,
} from '@/lib/people-data'

export type LeaveRequest = {
  /** Unique across all employees: `${employeeId}:${leaveId}` */
  uid: string
  leaveId: string
  /** Numeric employees.id represented as a string for route and UI compatibility. */
  employeeId: string
  employeeCode: string
  employeeName: string
  role: string
  team: string
  type: LeaveType
  from: string
  to: string
  duration: LeaveDuration
  status: LeaveStatus
  reason: string
  requestedOn: string | null
  /** Leave days charged (working days, halved for half-day leave). */
  days: number
}

export type NewLeaveInput = {
  type: LeaveType
  from: string
  to: string
  duration: LeaveDuration
  reason: string
}

export const leaveTypes: LeaveType[] = ['Annual', 'Sick', 'Casual']
export const leaveDurations: LeaveDuration[] = ['Full day', 'Half day']
export const leaveStatuses: LeaveStatus[] = ['Pending', 'Approved', 'Rejected']

export const leaveTypeLabel: Record<LeaveType, string> = {
  Annual: 'Annual leave',
  Sick: 'Sick leave',
  Casual: 'Casual leave',
}

export type Holiday = {
  id: number
  name: string
  date: string
  hoursPerDay: number
}

export type HolidayInput = Pick<Holiday, 'name' | 'date' | 'hoursPerDay'>
export type CapacityOverloadSummary = { employee_id: number; week_start: string; overallocated_hours: number }

function capacityOverloadsFrom(body: Record<string, unknown>): CapacityOverloadSummary[] {
  if (!Array.isArray(body.capacity_overloads)) return []
  return body.capacity_overloads.map((value) => {
    const row = asRecord(value)
    return {
      employee_id: Number(row.employee_id),
      week_start: asIsoDate(row.week_start),
      overallocated_hours: Number(row.overallocated_hours),
    }
  })
}

export function leaveDays(l: Pick<LeaveRecord, 'from' | 'to' | 'duration'>): number {
  const days = workingDays(l.from, l.to)
  return l.duration === 'Half day' ? days / 2 : days
}

export function formatDays(days: number): string {
  return `${days} ${days === 1 ? 'day' : 'days'}`
}

export function todayISO(): string {
  const d = new Date()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${mm}-${dd}`
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function p(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return { y, m: m - 1, d }
}

/** "19–20 Sep", "28 Sep – 2 Oct", "26 Sep" (no year, as in the design). */
export function formatShortRange(from: string, to: string): string {
  const a = p(from)
  const b = p(to)
  if (from === to) return `${a.d} ${SHORT_MONTHS[a.m]}`
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${SHORT_MONTHS[b.m]}`
  return `${a.d} ${SHORT_MONTHS[a.m]} – ${b.d} ${SHORT_MONTHS[b.m]}`
}

function responseMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const data = body as Record<string, unknown>
    if (typeof data.message === 'string') return data.message
    if (typeof data.error === 'string') return data.error
  }
  return fallback
}

async function requestJson(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  })
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) throw new Error(responseMessage(body, 'Leave request failed.'))
  return body
}

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new Error('Invalid leave API response.')
  return value as Record<string, unknown>
}

function asIsoDate(value: unknown): string {
  if (typeof value !== 'string' && !(value instanceof Date)) {
    throw new Error('Invalid leave date returned by the API.')
  }
  return String(value).slice(0, 10)
}

function asLeaveStatus(value: unknown): LeaveStatus {
  const normalized = String(value).toLowerCase()
  if (normalized === 'pending') return 'Pending'
  if (normalized === 'approved') return 'Approved'
  if (normalized === 'rejected') return 'Rejected'
  throw new Error(`Unknown leave status returned by the API: ${String(value)}`)
}

function asLeaveType(value: unknown): LeaveType {
  const normalized = String(value).toLowerCase().replace(/\s+leave$/, '')
  if (normalized === 'annual') return 'Annual'
  if (normalized === 'sick') return 'Sick'
  if (normalized === 'casual' || normalized === 'personal') return 'Casual'
  throw new Error(`Unknown leave type returned by the API: ${String(value)}`)
}

function fromApi(value: unknown): LeaveRequest {
  const row = asRecord(value)
  const employeeId = String(row.employee_id ?? row.employeeId ?? '')
  const leaveId = String(row.id ?? '')
  if (!/^\d+$/.test(employeeId) || !/^\d+$/.test(leaveId)) {
    throw new Error('The leaves API returned an invalid employee or leave ID.')
  }
  const from = asIsoDate(row.start_date ?? row.from)
  const to = asIsoDate(row.end_date ?? row.to)
  const hoursPerDay = Number(row.hours_per_day)
  const weeklyCapacity = Number(row.weekly_capacity)
  const duration: LeaveDuration =
    row.duration === 'Half day' ||
    (Number.isFinite(hoursPerDay) &&
      Number.isFinite(weeklyCapacity) &&
      hoursPerDay > 0 &&
      hoursPerDay <= weeklyCapacity / 10)
      ? 'Half day'
      : 'Full day'
  const requestedOnValue = row.requested_on ?? row.created_at ?? row.requestedOn

  const request = {
    uid: `${employeeId}:${leaveId}`,
    leaveId,
    employeeId,
    employeeCode: employeeId,
    employeeName: String(row.employee_name ?? row.name ?? ''),
    role: String(row.employee_role ?? row.role ?? '—'),
    team: String(row.department ?? row.team ?? '—'),
    type: asLeaveType(row.type ?? row.leave_type),
    from,
    to,
    duration,
    status: asLeaveStatus(row.status),
    reason: typeof row.reason === 'string' ? row.reason : typeof row.leave_reason === 'string' ? row.leave_reason : '',
    requestedOn: requestedOnValue ? asIsoDate(requestedOnValue) : null,
    days: 0,
  }
  return { ...request, days: leaveDays(request) }
}

/** Read database-backed leave requests from GET /api/leaves. */
export async function fetchLeaveRequests(): Promise<LeaveRequest[]> {
  const body = asRecord(await requestJson('/api/leaves'))
  if (!Array.isArray(body.leaves)) throw new Error('The leaves API returned an invalid response.')
  return body.leaves.map(fromApi)
}

function fromHolidayApi(value: unknown): Holiday {
  const row = asRecord(value)
  const id = Number(row.id)
  const hoursPerDay = Number(row.hours_per_day)
  if (!Number.isSafeInteger(id) || id <= 0 ||
      !Number.isFinite(hoursPerDay) || hoursPerDay <= 0 || hoursPerDay > 24) {
    throw new Error('The holidays API returned an invalid holiday.')
  }
  return {
    id,
    name: String(row.name ?? ''),
    date: asIsoDate(row.holiday_date),
    hoursPerDay,
  }
}

export async function fetchHolidays(): Promise<Holiday[]> {
  const body = asRecord(await requestJson('/api/holidays'))
  if (!Array.isArray(body.holidays)) throw new Error('The holidays API returned an invalid response.')
  return body.holidays.map(fromHolidayApi)
}

export async function saveHoliday(input: HolidayInput, id?: number): Promise<{ holiday: Holiday; capacityOverloads: CapacityOverloadSummary[] }> {
  const body = asRecord(await requestJson(
    id === undefined ? '/api/holidays' : `/api/holidays/${encodeURIComponent(id)}`,
    {
      method: id === undefined ? 'POST' : 'PATCH',
      body: JSON.stringify({
        name: input.name.trim(),
        holiday_date: input.date,
        hours_per_day: input.hoursPerDay,
      }),
    },
  ))
  return {
    holiday: fromHolidayApi(body.holiday),
    capacityOverloads: capacityOverloadsFrom(body),
  }
}

export async function deleteHoliday(id: number): Promise<CapacityOverloadSummary[]> {
  return capacityOverloadsFrom(asRecord(await requestJson(
    `/api/holidays/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  )))
}

export async function fetchCurrentUser(): Promise<{
  id: number
  employeeId: number | null
  name: string
  email: string
  role: WorkspaceRole
}> {
  const body = asRecord(await requestJson('/api/auth/session'))
  const user = asRecord(body.user)
  const role = user.role
  if (!isWorkspaceRole(role)) throw new Error('The authenticated user has an invalid role.')
  const id = Number(user.id)
  const employeeId = user.employeeId === null ? null : Number(user.employeeId)
  if (!Number.isSafeInteger(id) || id <= 0 ||
      (employeeId !== null && (!Number.isSafeInteger(employeeId) || employeeId <= 0))) {
    throw new Error('The authenticated user has an invalid ID.')
  }
  return {
    id,
    employeeId,
    name: String(user.name),
    email: String(user.email),
    role,
  }
}

/** Overlapping Pending/Approved leave for the same employee (rejected leave is ignored). */
export function findOverlap(
  requests: LeaveRequest[],
  from: string,
  to: string,
  ignoreLeaveId?: string,
): LeaveRequest | undefined {
  return requests.find(
    (r) =>
      r.leaveId !== ignoreLeaveId &&
      r.status !== 'Rejected' &&
      r.from <= to &&
      from <= r.to,
  )
}

export function validateNewLeave(input: NewLeaveInput): string | null {
  if (!input.from || !input.to) return 'Start and end dates are required.'
  if (input.to < input.from) return 'End date cannot be earlier than start date.'
  if (workingDays(input.from, input.to) === 0) return 'The selected dates contain no working days.'
  return null
}

function leavePayload(input: NewLeaveInput) {
  return {
    type: input.type,
    start_date: input.from,
    end_date: input.to,
    duration: input.duration,
    reason: input.reason.trim(),
  }
}

export async function createLeave(input: NewLeaveInput): Promise<void> {
  const invalid = validateNewLeave(input)
  if (invalid) throw new Error(invalid)
  await requestJson('/api/leaves', {
    method: 'POST',
    body: JSON.stringify(leavePayload(input)),
  })
}

export async function updateLeaveStatus(leaveId: string, status: LeaveStatus): Promise<CapacityOverloadSummary[]> {
  return capacityOverloadsFrom(asRecord(await requestJson(`/api/leaves/${encodeURIComponent(leaveId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ status: status.toLowerCase() }),
  })))
}

export async function deleteLeave(leaveId: string): Promise<void> {
  await requestJson(`/api/leaves/${encodeURIComponent(leaveId)}`, { method: 'DELETE' })
}
