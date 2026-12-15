import type { PoolClient } from 'pg'

type Queryable = Pick<PoolClient, 'query'>

/**
 * PostgreSQL row-level locking via `lockEmployeesByIds` (`SELECT ... FOR UPDATE`)
 * is the single source of truth across multi-instance / serverless deployments.
 * Kept as a safe no-op release handle so existing callers remain type-compatible
 * without relying on single-process in-memory Map locks.
 */
export async function acquireEmployeeMutex(
  _tenantId: number,
  _employeeId: number,
): Promise<() => void> {
  return () => {}
}

export function isoDate(value: string | Date): string {
  if (!(value instanceof Date)) return String(value).slice(0, 10)

  return [
    value.getUTCFullYear(),
    String(value.getUTCMonth() + 1).padStart(2, '0'),
    String(value.getUTCDate()).padStart(2, '0'),
  ].join('-')
}

export type CapacityDayInput = {
  date: string
  approvedLeaveHours?: number[]
  pendingLeaveHours?: number[]
  holidayHours?: number
}

export type CapacitySnapshot = {
  employee_id: number
  employee_name: string
  role: string
  department: string
  weekly_capacity: number
  week_start: string
  booked_hours: number
  leave_holiday_deduction: number
  effective_capacity: number
  available_hours: number
  overallocated_hours: number
  utilization_percentage: number | null
}

export type SustainedOverloadSummary = {
  employee_id: number
  employee_name: string
  is_sustained_overload: boolean
  max_consecutive_weeks: number
  overloaded_weeks: string[]
}

function areConsecutiveWeeks(previousWeek: string, currentWeek: string): boolean {
  const previous = new Date(`${previousWeek}T00:00:00.000Z`)
  const current = new Date(`${currentWeek}T00:00:00.000Z`)

  if (
    Number.isNaN(previous.getTime()) ||
    Number.isNaN(current.getTime())
  ) {
    return false
  }

  const difference = current.getTime() - previous.getTime()
  return difference === 7 * 24 * 60 * 60 * 1000
}

export function detectSustainedOverloadFromSnapshots(
  snapshots: CapacitySnapshot[],
  thresholdPercentage = 100,
  consecutiveWeeksRequired = 2,
): SustainedOverloadSummary[] {
  const safeThreshold = Number.isFinite(thresholdPercentage)
    ? thresholdPercentage
    : 100

  const requiredWeeks = Number.isFinite(consecutiveWeeksRequired)
    ? Math.max(1, Math.floor(consecutiveWeeksRequired))
    : 2

  const byEmployee = new Map<number, CapacitySnapshot[]>()

  for (const snap of snapshots) {
    const list = byEmployee.get(snap.employee_id) ?? []
    list.push(snap)
    byEmployee.set(snap.employee_id, list)
  }

  const summaries: SustainedOverloadSummary[] = []

  for (const [employeeId, empSnaps] of byEmployee.entries()) {
    const snapshotsByWeek = new Map<string, CapacitySnapshot>()

    for (const snapshot of empSnaps) {
      const weekStart = isoDate(snapshot.week_start)
      snapshotsByWeek.set(weekStart, {
        ...snapshot,
        week_start: weekStart,
      })
    }

    const ordered = [...snapshotsByWeek.values()].sort((a, b) =>
      a.week_start.localeCompare(b.week_start),
    )

    let streak = 0
    let maxStreak = 0
    let previousWeek: string | null = null

    const overloadedWeeks: string[] = []

    for (const row of ordered) {
      const isOverloaded =
        row.overallocated_hours > 0 ||
        (row.utilization_percentage !== null &&
          row.utilization_percentage > safeThreshold)

      if (isOverloaded) {
        overloadedWeeks.push(row.week_start)

        if (
          previousWeek !== null &&
          areConsecutiveWeeks(previousWeek, row.week_start)
        ) {
          streak += 1
        } else {
          streak = 1
        }

        maxStreak = Math.max(maxStreak, streak)
      } else {
        streak = 0
      }

      previousWeek = row.week_start
    }

    summaries.push({
      employee_id: employeeId,
      employee_name: ordered[0]?.employee_name ?? `Employee #${employeeId}`,
      is_sustained_overload: maxStreak >= requiredWeeks,
      max_consecutive_weeks: maxStreak,
      overloaded_weeks: overloadedWeeks,
    })
  }

  return summaries
}

export function projectDateWarnings(
  projectStart: string | Date | null | undefined,
  projectEnd: string | Date | null | undefined,
  bookingStart: string,
  bookingEnd: string,
): string[] {
  const start = projectStart == null ? null : isoDate(projectStart)
  const end = projectEnd == null ? null : isoDate(projectEnd)

  const warnings: string[] = []

  if (start && bookingStart < start) {
    warnings.push(`Booking starts before the project start date (${start}).`)
  }

  if (end && bookingEnd > end) {
    warnings.push(`Booking ends after the project end date (${end}).`)
  }

  return warnings
}

export function mondayOfDate(value: string): string {
  const date = new Date(`${value}T00:00:00.000Z`)

  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid date')
  }

  const day = date.getUTCDay()
  date.setUTCDate(date.getUTCDate() - ((day + 6) % 7))

  return date.toISOString().slice(0, 10)
}

export function weeksForDateRange(
  startDate: string,
  endDate: string,
): string[] {
  if (
    Number.isNaN(Date.parse(`${startDate}T00:00:00.000Z`)) ||
    Number.isNaN(Date.parse(`${endDate}T00:00:00.000Z`))
  ) {
    throw new RangeError('Invalid date range')
  }

  if (endDate < startDate) {
    throw new RangeError('End date cannot be before start date')
  }

  const weeks: string[] = []
  const endWeek = mondayOfDate(endDate)
  let week = mondayOfDate(startDate)

  while (week <= endWeek) {
    weeks.push(week)

    const date = new Date(`${week}T00:00:00.000Z`)
    date.setUTCDate(date.getUTCDate() + 7)
    week = date.toISOString().slice(0, 10)
  }

  return weeks
}

export function hoursForWeekInDateRange(
  weeklyHours: number,
  weekStart: string,
  startDate: string,
  endDate: string,
): number {
  if (
    !Number.isFinite(weeklyHours) ||
    weeklyHours < 0 ||
    endDate < startDate
  ) {
    return 0
  }

  const monday = new Date(`${weekStart}T00:00:00.000Z`)

  if (Number.isNaN(monday.getTime())) {
    throw new RangeError('Invalid week start date')
  }

  let workingDays = 0

  for (let offset = 0; offset < 5; offset += 1) {
    const date = new Date(monday)
    date.setUTCDate(date.getUTCDate() + offset)

    const day = date.toISOString().slice(0, 10)

    if (day >= startDate && day <= endDate) {
      workingDays += 1
    }
  }

  return Number(((weeklyHours * workingDays) / 5).toFixed(2))
}

export function utilizationPercentage(
  bookedHours: number,
  effectiveCapacity: number,
): number | null {
  if (effectiveCapacity <= 0) {
    return bookedHours > 0 ? null : 0
  }

  return (bookedHours / effectiveCapacity) * 100
}

export function calculateEffectiveCapacity(
  weeklyCapacity: number,
  deductionHours: number,
): number {
  return Math.max(0, weeklyCapacity - deductionHours)
}

export function calculateLeaveHolidayDeduction(
  weeklyCapacity: number,
  days: CapacityDayInput[],
): number {
  const maximumDailyHours = Math.max(0, weeklyCapacity / 5)

  return days.reduce((total, day) => {
    const weekday = new Date(`${day.date}T00:00:00.000Z`).getUTCDay()

    if (weekday === 0 || weekday === 6) {
      return total
    }

    const approvedLeave = Math.max(0, ...(day.approvedLeaveHours ?? []))
    const holiday = Math.max(0, day.holidayHours ?? 0)

    return total + Math.min(
      maximumDailyHours,
      Math.max(approvedLeave, holiday),
    )
  }, 0)
}

export function availableForAllocation(
  effectiveCapacity: number,
  bookedHours: number,
  replaceableProjectHours = 0,
): number {
  return Math.max(
    0,
    effectiveCapacity - (bookedHours - replaceableProjectHours),
  )
}

export async function getCapacitySnapshots(
  queryable: Queryable,
  tenantId: number,
  weekStarts: string[],
  employeeIds?: number[],
): Promise<CapacitySnapshot[]> {
  const weeks = Array.from(new Set(weekStarts))

  if (weeks.length === 0) {
    return []
  }

  const result = await queryable.query(
    `WITH selected_weeks AS (
       SELECT unnest($2::date[]) AS week_start
     )
     SELECT e.id AS employee_id, e.name AS employee_name, e.role, e.department,
            e.weekly_capacity, w.week_start::text AS week_start,
            COALESCE(bookings.booked_hours, 0) AS booked_hours,
            COALESCE(deductions.hours, 0) AS leave_holiday_deduction,
            GREATEST(e.weekly_capacity - COALESCE(deductions.hours, 0), 0) AS effective_capacity,
            GREATEST(
              GREATEST(e.weekly_capacity - COALESCE(deductions.hours, 0), 0)
              - COALESCE(bookings.booked_hours, 0),
              0
            ) AS available_hours,
            GREATEST(
              COALESCE(bookings.booked_hours, 0)
              - GREATEST(e.weekly_capacity - COALESCE(deductions.hours, 0), 0),
              0
            ) AS overallocated_hours,
            CASE
              WHEN GREATEST(e.weekly_capacity - COALESCE(deductions.hours, 0), 0) > 0
                THEN COALESCE(bookings.booked_hours, 0) * 100.0
                  / GREATEST(e.weekly_capacity - COALESCE(deductions.hours, 0), 0)
              WHEN COALESCE(bookings.booked_hours, 0) = 0 THEN 0
              ELSE NULL
            END AS utilization_percentage
     FROM employees e
     CROSS JOIN selected_weeks w
     LEFT JOIN LATERAL (
       SELECT SUM(a.allocation_hours) AS booked_hours
       FROM allocations a
       WHERE a.tenant_id = e.tenant_id
         AND a.employee_id = e.id
         AND a.week_start = w.week_start
     ) bookings ON TRUE
     LEFT JOIN LATERAL (
       SELECT COALESCE(SUM(LEAST(
         e.weekly_capacity / 5.0,
         GREATEST(COALESCE(l.hours_per_day, 0), COALESCE(h.hours_per_day, 0))
       )), 0) AS hours
       FROM generate_series(w.week_start, w.week_start + 6, interval '1 day') days(day)
       LEFT JOIN LATERAL (
         SELECT MAX(hours_per_day) AS hours_per_day
         FROM leaves
         WHERE tenant_id = e.tenant_id
           AND employee_id = e.id
           AND status = 'approved'
           AND days.day::date BETWEEN start_date AND end_date
       ) l ON TRUE
       LEFT JOIN LATERAL (
         SELECT MAX(hours_per_day) AS hours_per_day
         FROM holidays
         WHERE tenant_id = e.tenant_id
           AND holiday_date = days.day::date
       ) h ON TRUE
       WHERE EXTRACT(ISODOW FROM days.day) BETWEEN 1 AND 5
     ) deductions ON TRUE
     WHERE e.tenant_id = $1
       AND ($3::integer[] IS NULL OR e.id = ANY($3::integer[]))
     ORDER BY e.id, w.week_start`,
    [tenantId, weeks, employeeIds ?? null],
  )

  return result.rows.map((row) => ({
    employee_id: Number(row.employee_id),
    employee_name: String(row.employee_name),
    role: String(row.role ?? ''),
    department: String(row.department ?? ''),
    weekly_capacity: Number(row.weekly_capacity),
    week_start: isoDate(row.week_start as string | Date),
    booked_hours: Number(row.booked_hours),
    leave_holiday_deduction: Number(row.leave_holiday_deduction),
    effective_capacity: Number(row.effective_capacity),
    available_hours: Number(row.available_hours),
    overallocated_hours: Number(row.overallocated_hours),
    utilization_percentage:
      row.utilization_percentage === null
        ? null
        : Number(row.utilization_percentage),
  }))
}

export async function getCapacityOverloads(
  queryable: Queryable,
  tenantId: number,
  weekStarts: string[],
  employeeIds?: number[],
): Promise<Array<CapacitySnapshot & { overallocated_hours: number }>> {
  return (
    await getCapacitySnapshots(queryable, tenantId, weekStarts, employeeIds)
  ).filter((snapshot) => snapshot.overallocated_hours > 0)
}

export async function lockTenantEmployees(
  queryable: Queryable,
  tenantId: number,
): Promise<number[]> {
  const result = await queryable.query(
    `SELECT id FROM employees
     WHERE tenant_id = $1
     ORDER BY id
     FOR UPDATE`,
    [tenantId],
  )

  return result.rows.map((row) => Number(row.id))
}

export async function lockEmployeesByIds(
  queryable: Queryable,
  tenantId: number,
  employeeIds: number[],
): Promise<number[]> {
  const sortedIds = [...new Set(employeeIds)].sort((a, b) => a - b)

  if (sortedIds.length === 0) {
    return []
  }

  const result = await queryable.query(
    `SELECT id FROM employees
     WHERE tenant_id = $1
       AND id = ANY($2::integer[])
     ORDER BY id
     FOR UPDATE`,
    [tenantId, sortedIds],
  )

  return result.rows.map((row) => Number(row.id))
}