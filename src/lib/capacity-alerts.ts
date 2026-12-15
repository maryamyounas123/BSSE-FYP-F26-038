
// Capacity alerts are derived from tenant-scoped employee, allocation, leave and holiday data.
// Resolution status is persisted separately in the capacity_alert_resolutions table.

export type AlertSeverity = 'Critical' | 'High' | 'Medium'
export type AlertKind = 'Overloaded' | 'At risk'

/** Thresholds. 90% and 100% match the Planner colour bands (amber 90-100, red over 100).
 *  The 120% Critical cut-off is NOT defined elsewhere in the project: change it here. */
export const AT_RISK_FROM_PCT = 90
export const OVERLOAD_ABOVE_PCT = 100
export const CRITICAL_ABOVE_PCT = 120
export const ALERT_WEEKS = 12

export type OverloadRule = {
  warning_threshold: number
  critical_threshold: number
  consecutive_weeks: number
  enabled: boolean
}

export type AlertProject = { id: number; name: string; hours: number }

export type CapacityAlert = {
  /** `${employeeId}:${weekStart}` */
  id: string
  /** Changes when hours or capacity change, so a resolved alert re-opens if it gets worse. */
  fingerprint: string
  employeeId: number
  employeeName: string
  role: string
  department: string
  weekStart: string
  projects: AlertProject[]
  allocatedHours: number
  weeklyCapacity: number
  leaveHolidayHours: number
  /** Weekly capacity minus approved leave and holidays (same as /api/capacity). */
  availableCapacity: number
  /** null when no capacity is left but hours are booked */
  utilization: number | null
  overloadHours: number
  severity: AlertSeverity
  kind: AlertKind
}

export type EmployeeLookup = {
  id: number
  name: string
  role: string
  department: string
}

type AllocationRow = {
  employee_id: number | string
  employee_name: string
  project_id: number | string
  project_name: string
  allocation_hours: number | string
  week_start: string
  weekly_capacity: number | string
  leave_holiday_deduction: number | string
  effective_capacity: number | string
}

export function mondayISO(base: Date = new Date()): string {
  const d = new Date(base)
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7))

  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}

function addWeeks(iso: string, weeks: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + weeks * 7))
    .toISOString()
    .slice(0, 10)
}

export function buildAlerts(
  rows: AllocationRow[],
  employees: EmployeeLookup[],
  fromWeek: string,
  weeks = ALERT_WEEKS,
  rule: OverloadRule = {
    warning_threshold: AT_RISK_FROM_PCT,
    critical_threshold: CRITICAL_ABOVE_PCT,
    consecutive_weeks: 1,
    enabled: true,
  },
): CapacityAlert[] {
  const roundHours = (value: number) =>
    Math.round((value + Number.EPSILON) * 100) / 100

  const lastWeek = addWeeks(fromWeek, weeks - 1)
  const byEmployee = new Map(employees.map((e) => [e.id, e]))
  const groups = new Map<string, AllocationRow[]>()

  for (const row of rows) {
    const week = String(row.week_start).slice(0, 10)

    if (week < fromWeek || week > lastWeek) continue

    const key = `${Number(row.employee_id)}:${week}`
    const list = groups.get(key)

    if (list) {
      list.push({ ...row, week_start: week })
    } else {
      groups.set(key, [{ ...row, week_start: week }])
    }
  }

  const alerts: CapacityAlert[] = []

  for (const [key, group] of groups) {
    const first = group[0]
    const employeeId = Number(first.employee_id)

    // Round hours before calculating utilization to avoid floating-point errors.
    const allocated = roundHours(
      group.reduce((sum, r) => sum + Number(r.allocation_hours), 0),
    )
    const capacity = roundHours(Number(first.weekly_capacity))
    const available = roundHours(Number(first.effective_capacity))
    const leave = roundHours(Number(first.leave_holiday_deduction))

    if (allocated <= 0) continue

    const utilRaw =
      available > 0 ? (allocated / available) * 100 : null

    // Treat tiny floating-point differences around 100% as exactly 100%.
    const isOverloaded =
      utilRaw !== null && utilRaw > OVERLOAD_ABOVE_PCT + 0.000001

    let kind: AlertKind
    let severity: AlertSeverity

    if (utilRaw === null || isOverloaded) {
      kind = 'Overloaded'
      severity =
        utilRaw === null || utilRaw >= rule.critical_threshold
          ? 'Critical'
          : 'High'
    } else if (utilRaw >= rule.warning_threshold) {
      kind = 'At risk'
      severity = 'Medium'
    } else {
      continue
    }

    const projectMap = new Map<number, AlertProject>()

    for (const r of group) {
      const id = Number(r.project_id)
      const hours = Number(r.allocation_hours)
      const existing = projectMap.get(id)

      if (existing) {
        existing.hours = roundHours(existing.hours + hours)
      } else {
        projectMap.set(id, {
          id,
          name: r.project_name,
          hours: roundHours(hours),
        })
      }
    }

    const info = byEmployee.get(employeeId)

    alerts.push({
      id: key,
      fingerprint: `${key}:${allocated}:${available}`,
      employeeId,
      employeeName: info?.name || first.employee_name,
      role: info?.role || '—',
      department: info?.department || '—',
      weekStart: String(first.week_start).slice(0, 10),
      projects: Array.from(projectMap.values()).sort(
        (a, b) => b.hours - a.hours,
      ),
      allocatedHours: allocated,
      weeklyCapacity: capacity,
      leaveHolidayHours: leave,
      availableCapacity: available,
      utilization: utilRaw === null ? null : Math.round(utilRaw),
      overloadHours: roundHours(Math.max(0, allocated - available)),
      severity,
      kind,
    })
  }

  const qualifiedAlerts: CapacityAlert[] = rule.enabled ? alerts : []
  const alertsByEmployee = new Map<number, CapacityAlert[]>()

  for (const alert of qualifiedAlerts) {
    const list = alertsByEmployee.get(alert.employeeId) ?? []
    list.push(alert)
    alertsByEmployee.set(alert.employeeId, list)
  }

  const consecutiveFiltered = Array.from(alertsByEmployee.values()).flatMap(
    (employeeAlerts) => {
      const sorted = employeeAlerts.sort((a, b) =>
        a.weekStart.localeCompare(b.weekStart),
      )

      const accepted = new Set<string>()
      let run: CapacityAlert[] = []

      for (const alert of sorted) {
        if (
          run.length &&
          addWeeks(run[run.length - 1].weekStart, 1) !== alert.weekStart
        ) {
          if (run.length >= rule.consecutive_weeks) {
            run.forEach((item) => accepted.add(item.id))
          }

          run = []
        }

        run.push(alert)
      }

      if (run.length >= rule.consecutive_weeks) {
        run.forEach((item) => accepted.add(item.id))
      }

      return sorted.filter((alert) => accepted.has(alert.id))
    },
  )

  const rank: Record<AlertSeverity, number> = {
    Critical: 0,
    High: 1,
    Medium: 2,
  }

  return consecutiveFiltered.sort(
    (a, b) =>
      rank[a.severity] - rank[b.severity] ||
      a.weekStart.localeCompare(b.weekStart) ||
      a.employeeName.localeCompare(b.employeeName),
  )
}

export async function fetchCapacityAlerts(): Promise<{
  alerts: CapacityAlert[]
  employees: EmployeeLookup[]
  resolved: string[]
  rule: OverloadRule
}> {
  const startWeek = mondayISO()

  const [allocRes, empRes, resolutionRes, overloadRes] = await Promise.all([
    fetch('/api/allocations'),
    fetch('/api/employees'),
    fetch('/api/capacity/alerts'),
    fetch(`/api/overloads?start_date=${startWeek}&weeks=${ALERT_WEEKS}`),
  ])

  const [allocData, empData, resolutionData, overloadData] =
    await Promise.all([
      allocRes.json(),
      empRes.json(),
      resolutionRes.json(),
      overloadRes.json(),
    ])

  if (!allocRes.ok || !allocData.success) {
    throw new Error(allocData.message || 'Failed to load allocations')
  }

  if (!empRes.ok || !empData.success) {
    throw new Error(empData.message || 'Failed to load employees')
  }

  if (
    !resolutionRes.ok ||
    !resolutionData.success ||
    !Array.isArray(resolutionData.resolved)
  ) {
    throw new Error(
      resolutionData.message || 'Failed to load alert resolutions',
    )
  }

  if (
    !overloadRes.ok ||
    !overloadData.success ||
    !Array.isArray(overloadData.overloads)
  ) {
    throw new Error(
      overloadData.message || 'Failed to calculate sustained overload alerts',
    )
  }

  const employees: EmployeeLookup[] = (
    empData.employees as Record<string, unknown>[]
  ).map((e) => ({
    id: Number(e.id),
    name: String(e.name ?? ''),
    role: String(e.role ?? ''),
    department: String(e.department ?? ''),
  }))

  const backendAlertKeys = new Set<string>(
    (overloadData.overloads as Record<string, unknown>[]).map((item) =>
      `${Number(item.employee_id)}:${String(item.week_start).slice(0, 10)}`,
    ),
  )

  const calculated = buildAlerts(
    allocData.allocations as AllocationRow[],
    employees,
    startWeek,
    ALERT_WEEKS,
    resolutionData.rule as OverloadRule,
  )

  // The backend endpoint is authoritative for configured thresholds and sustained-week rules.
  // The client still enriches those qualifying employee-weeks with project names and hours.
  return {
    alerts: calculated.filter((alert) => backendAlertKeys.has(alert.id)),
    employees,
    resolved: resolutionData.resolved.filter(
      (value: unknown): value is string => typeof value === 'string',
    ),
    rule: resolutionData.rule as OverloadRule,
  }
}
