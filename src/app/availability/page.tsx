'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Flame } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { Toast, cardCls, inputCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { cn } from '@/lib/utils'

const LOW_THRESHOLD = 12

const ranges = {
  'Next 12 weeks': 12,
  'Next 24 weeks': 24,
} as const

type Range = keyof typeof ranges

type ForecastRow = {
  week_start: string
  department: string
  employee_count: number
  total_capacity: number
  total_effective_capacity: number
  total_booked: number
  total_available: number
  overallocated_hours: number
}

type Employee = {
  id: number
  name: string
  role: string
  department: string
  weekly_capacity: number
  effective_capacity: number
  booked_hours: number
  available_hours: number
  overallocated_hours: number
  utilization_percentage: number | null
}

type SustainedOverloadInfo = {
  sustained: boolean
  consecutiveWeeks: number
  totalOverloadWeeks: number
}

function formatDate(value: string) {
  return new Date(`${value}T00:00:00`).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
  })
}

function roundHours(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function getCurrentMonday() {
  const now = new Date()
  const day = now.getDay()
  const diff = (day + 6) % 7

  now.setDate(now.getDate() - diff)

  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-')
}

function getStartDateSnapshot() {
  return getCurrentMonday()
}

function getServerStartDateSnapshot() {
  return ''
}

function subscribeToStartDate() {
  return () => {}
}

export default function AvailabilityPage() {
  const [team, setTeam] = useState('All teams')
  const [range, setRange] = useState<Range>('Next 12 weeks')
  const [forecast, setForecast] = useState<ForecastRow[]>([])
  const [employees, setEmployees] = useState<Employee[]>([])
  const [sustainedByEmployee, setSustainedByEmployee] = useState<Record<number, SustainedOverloadInfo>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const startDate = useSyncExternalStore(
    subscribeToStartDate,
    getStartDateSnapshot,
    getServerStartDateSnapshot,
  )

  const count = ranges[range]

  useEffect(() => {
    if (!startDate) return

    const controller = new AbortController()

    async function loadData() {
      try {
        setLoading(true)
        setError(null)

        const [forecastResponse, employeeResponse, overloadsResponse] = await Promise.all([
          fetch(
            `/api/capacity?start_date=${startDate}&weeks=${count}`,
            {
              signal: controller.signal,
              cache: 'no-store',
            },
          ),
          fetch(
            `/api/employees?week_start=${startDate}`,
            {
              signal: controller.signal,
              cache: 'no-store',
            },
          ),
          fetch(
            `/api/overloads?start_date=${startDate}&weeks=${count}`,
            {
              signal: controller.signal,
              cache: 'no-store',
            },
          ).catch(() => null),
        ])

        const [forecastData, employeeData, overloadsData] = await Promise.all([
          forecastResponse.json(),
          employeeResponse.json(),
          overloadsResponse ? overloadsResponse.json().catch(() => null) : Promise.resolve(null),
        ])

        if (!forecastResponse.ok || !forecastData.success) {
          throw new Error(
            forecastData.message || 'Failed to load availability forecast',
          )
        }

        if (!employeeResponse.ok || !employeeData.success) {
          throw new Error(
            employeeData.message || 'Failed to load employees',
          )
        }

        setForecast(forecastData.forecast || [])

        setEmployees(
          (employeeData.employees || []).map((employee: Employee) => ({
            ...employee,
            id: Number(employee.id),
            weekly_capacity: Number(employee.weekly_capacity),
            effective_capacity: Number(employee.effective_capacity),
            booked_hours: Number(employee.booked_hours),
            available_hours: Number(employee.available_hours),
            overallocated_hours: Number(employee.overallocated_hours),
            utilization_percentage:
              employee.utilization_percentage === null
                ? null
                : Number(employee.utilization_percentage),
          })),
        )

        const sustainedMap: Record<number, SustainedOverloadInfo> = {}
        const rawOverloads = Array.isArray(overloadsData?.overloads)
          ? overloadsData.overloads
          : Array.isArray(overloadsData?.alerts)
            ? overloadsData.alerts
            : []

        const weeksByEmployee = new Map<number, string[]>()
        for (const item of rawOverloads) {
          const row = item as Record<string, unknown>
          const empId = Number(row.employee_id ?? row.id)
          if (!Number.isInteger(empId) || empId <= 0) continue

          if (typeof row.sustained === 'boolean' || typeof row.is_sustained === 'boolean') {
            sustainedMap[empId] = {
              sustained: Boolean(row.sustained ?? row.is_sustained),
              consecutiveWeeks: Number(row.consecutive_weeks ?? row.streak ?? 2),
              totalOverloadWeeks: Number(row.overloaded_weeks ?? row.consecutive_weeks ?? 2),
            }
          } else if (row.week_start) {
            const list = weeksByEmployee.get(empId) ?? []
            list.push(String(row.week_start).slice(0, 10))
            weeksByEmployee.set(empId, list)
          }
        }

        for (const [empId, weekList] of weeksByEmployee.entries()) {
          if (sustainedMap[empId]) continue
          const uniqueWeeks = Array.from(new Set(weekList)).sort()
          let maxStreak = uniqueWeeks.length > 0 ? 1 : 0
          let currentStreak = maxStreak
          for (let i = 1; i < uniqueWeeks.length; i++) {
            const prev = new Date(`${uniqueWeeks[i - 1]}T00:00:00Z`).getTime()
            const curr = new Date(`${uniqueWeeks[i]}T00:00:00Z`).getTime()
            const diffDays = Math.round((curr - prev) / 86400000)
            if (diffDays === 7) {
              currentStreak += 1
              maxStreak = Math.max(maxStreak, currentStreak)
            } else {
              currentStreak = 1
            }
          }
          sustainedMap[empId] = {
            sustained: maxStreak >= 2,
            consecutiveWeeks: maxStreak,
            totalOverloadWeeks: uniqueWeeks.length,
          }
        }

        setSustainedByEmployee(sustainedMap)
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return

        setError(
          err instanceof Error ? err.message : 'Something went wrong',
        )
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      }
    }

    loadData()

    return () => controller.abort()
  }, [startDate, count, reloadKey])

  const dates = useMemo(
    () =>
      Array.from(
        new Set(forecast.map((item) => item.week_start)),
      ).sort(),
    [forecast],
  )

  const departments = useMemo(
    () =>
      Array.from(
        new Set([
          ...forecast.map((item) => item.department),
          ...employees.map((employee) => employee.department),
        ].filter(Boolean)),
      ).sort(),
    [forecast, employees],
  )

  const rows = useMemo(() => {
    const filtered =
      team === 'All teams'
        ? forecast
        : forecast.filter((item) => item.department === team)

    return departments
      .filter((department) =>
        team === 'All teams' ? true : department === team,
      )
      .map((department) => ({
        team: department,
        hours: dates.map((date) => {
          const item = filtered.find(
            (row) =>
              row.department === department &&
              row.week_start === date,
          )

          return item ? Number(item.total_available) : 0
        }),
      }))
  }, [forecast, dates, team, departments])

  const max = Math.max(1, ...rows.flatMap((row) => row.hours))

  const summary = useMemo(() => {
    const filtered =
      team === 'All teams'
        ? forecast
        : forecast.filter((item) => item.department === team)

    return {
      capacity: roundHours(
        filtered.reduce(
          (sum, item) => sum + Number(item.total_effective_capacity),
          0,
        ),
      ),
      booked: roundHours(
        filtered.reduce(
          (sum, item) => sum + Number(item.total_booked),
          0,
        ),
      ),
      available: roundHours(
        filtered.reduce(
          (sum, item) => sum + Number(item.total_available),
          0,
        ),
      ),
    }
  }, [forecast, team])

  const availableSoon = useMemo(
    () =>
      employees
        .filter(
          (employee) =>
            employee.available_hours > 0 &&
            (team === 'All teams' || employee.department === team),
        )
        .sort((a, b) => b.available_hours - a.available_hours),
    [employees, team],
  )

  const overloaded = useMemo(
    () =>
      employees
        .filter(
          (employee) =>
            (employee.overallocated_hours > 0 || sustainedByEmployee[employee.id]?.sustained) &&
            (team === 'All teams' || employee.department === team),
        )
        .sort(
          (a, b) =>
            (b.utilization_percentage ?? Infinity) -
            (a.utilization_percentage ?? Infinity),
        ),
    [employees, team, sustainedByEmployee],
  )

  return (
    <AppShell active="Availability Forecast">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">
              Availability forecast
            </h1>
            <p className="mt-1 text-[11px] text-[#71809a]">
              Actual free capacity by department across the next {count} weeks.
            </p>
          </div>

          <Link href="/team-recommendation" className={primaryBtn}>
            Find a team
          </Link>
        </div>

        <section className={cn(cardCls, 'mt-6')}>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <label className="relative w-full sm:w-[140px]">
              <span className="sr-only">Department</span>
              <select
                value={team}
                onChange={(e) => setTeam(e.target.value)}
                className={cn(inputCls, 'appearance-none pr-7')}
              >
                {['All teams', ...departments].map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
            </label>

            <label className="relative w-full sm:w-[140px]">
              <span className="sr-only">Range</span>
              <select
                value={range}
                onChange={(e) => setRange(e.target.value as Range)}
                className={cn(inputCls, 'appearance-none pr-7')}
              >
                {Object.keys(ranges).map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
            </label>
          </div>

          {loading ? (
            <p className="py-12 text-center text-sm text-[#71809a]">
              Loading availability forecast...
            </p>
          ) : error ? (
            <div className="flex flex-col items-center gap-3 py-12 text-center">
              <p className="text-sm text-red-600">{error}</p>
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => setReloadKey((k) => k + 1)}
              >
                Try again
              </button>
            </div>
          ) : (
            <>
              <div className="mt-5 grid grid-cols-3 gap-3">
                <div>
                  <p className="text-[9px] text-[#71809a]">Effective capacity</p>
                  <p className="mt-1 text-lg font-semibold text-[#102a55]">
                    {summary.capacity}h
                  </p>
                </div>
                <div>
                  <p className="text-[9px] text-[#71809a]">Booked</p>
                  <p className="mt-1 text-lg font-semibold text-[#102a55]">
                    {summary.booked}h
                  </p>
                </div>
                <div>
                  <p className="text-[9px] text-[#71809a]">Available</p>
                  <p className="mt-1 text-lg font-semibold text-[#102a55]">
                    {summary.available}h
                  </p>
                </div>
              </div>

              <div className="mt-6 overflow-x-auto">
                <div className="min-w-[620px]">
                  {rows.map((row) => (
                    <div
                      key={row.team}
                      className="flex items-end gap-3 border-b border-[#eef2f7] py-2"
                    >
                      <p className="w-[90px] shrink-0 self-center text-[11px] font-semibold text-[#102a55]">
                        {row.team}
                      </p>

                      <div className="flex flex-1 items-end gap-2">
                        {row.hours.map((hours, index) => {
                          const low = hours <= LOW_THRESHOLD

                          return (
                            <button
                              key={dates[index]}
                              onClick={() =>
                                setToast(
                                  `${row.team}: ${hours}h available in week of ${formatDate(dates[index])}`,
                                )
                              }
                              aria-label={`${row.team}, ${formatDate(dates[index])}: ${hours} available hours`}
                              className="group flex h-[38px] flex-1 flex-col justify-end"
                            >
                              <span className="mb-0.5 text-center text-[7px] italic text-[#71809a]">
                                {hours}h
                              </span>

                              <span
                                className={cn(
                                  'block rounded-sm transition-opacity group-hover:opacity-80',
                                  low ? 'bg-[#e14552]' : 'bg-[#93b3f0]',
                                )}
                                style={{
                                  height: `${Math.max(8, (hours / max) * 22)}px`,
                                }}
                              />
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ))}

                  {rows.length === 0 && (
                    <p className="py-8 text-center text-[10px] text-[#71809a]">
                      No employee capacity data is available for this period.
                    </p>
                  )}

                  <div className="flex gap-3 pt-2">
                    <span className="w-[90px] shrink-0" />
                    <div className="flex flex-1 gap-2">
                      {dates.map((date) => (
                        <span
                          key={date}
                          className="flex-1 text-center text-[7px] text-[#71809a]"
                        >
                          {formatDate(date)}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </>
          )}
        </section>

        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <section className={cardCls}>
            <h2 className="text-[11px] font-medium text-[#102a55]">
              Available soon
            </h2>

            {loading ? (
              <p className="mt-3 text-[10px] text-[#71809a]">
                Loading employees...
              </p>
            ) : error ? (
              <p className="mt-3 text-[10px] text-red-600">
                Employee availability could not be loaded.
              </p>
            ) : availableSoon.length === 0 ? (
              <p className="mt-3 text-[10px] text-[#71809a]">
                No employees currently have free capacity.
              </p>
            ) : (
              <ul className="mt-3">
                {availableSoon.map((employee) => {
                  const deduction = roundHours(
                    Math.max(0, employee.weekly_capacity - employee.effective_capacity),
                  )

                  return (
                    <li
                      key={employee.id}
                      className="flex items-center justify-between gap-3 border-t border-[#eef2f7] py-3 first:border-t-0"
                    >
                      <span>
                        <span className="block text-[11px] font-semibold text-[#102a55]">
                          {employee.name}
                        </span>
                        <span className="mt-0.5 block text-[8px] text-[#71809a]">
                          {employee.department} · {employee.role}
                        </span>
                        <span className="mt-0.5 block text-[8px] text-[#71809a]">
                          {employee.booked_hours}h booked of {employee.effective_capacity}h effective capacity
                          {deduction > 0 ? ` (-${deduction}h leave/holiday)` : ''}
                        </span>
                      </span>

                      <span className="shrink-0 rounded-full bg-[#e8fbf2] px-2 py-1 text-[8px] font-semibold text-[#0f9a6b]">
                        {employee.available_hours}h free
                      </span>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          <section className={cardCls}>
            <h2 className="text-[11px] font-medium text-[#102a55]">
              Capacity status
            </h2>
            <p className="mt-3 text-[10px] text-[#71809a]">
              Available hours are calculated from employee weekly capacity
              minus saved project allocations, approved leave and holidays.
            </p>
            <p className="mt-2 text-[10px] text-[#71809a]">
              Employees are sorted by their available hours for the selected
              department and current week.
            </p>
          </section>

          <section className={cn(cardCls, 'md:col-span-2')}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[11px] font-medium text-[#102a55]">
                Overloaded employees
              </h2>
              <Link
                href="/capacity/alerts"
                className="text-[10px] font-medium text-[#2868e8] hover:underline"
              >
                View all alerts
              </Link>
            </div>

            {loading ? (
              <p className="mt-3 text-[10px] text-[#71809a]">
                Loading employees...
              </p>
            ) : error ? (
              <p className="mt-3 text-[10px] text-red-600">
                Overloaded employees could not be loaded.
              </p>
            ) : overloaded.length === 0 ? (
              <p className="mt-3 text-[10px] text-[#71809a]">
                No employees are over capacity this week.
              </p>
            ) : (
              <ul className="mt-3">
                {overloaded.map((employee) => {
                  const sustainedInfo = sustainedByEmployee[employee.id]
                  const deduction = roundHours(
                    Math.max(0, employee.weekly_capacity - employee.effective_capacity),
                  )

                  return (
                    <li
                      key={employee.id}
                      className="border-t border-[#eef2f7] first:border-t-0"
                    >
                      <Link
                        href={`/capacity/alerts?employee_id=${employee.id}`}
                        className="flex items-center justify-between gap-3 py-3 hover:bg-[#f7f9fc]"
                      >
                        <span>
                          <span className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-[#102a55]">
                            {employee.name}
                            {sustainedInfo?.sustained && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-[#fde0e3] bg-[#fff0f1] px-2 py-0.5 text-[8px] font-semibold text-[#c92a3e]">
                                <Flame className="size-2.5" />
                                Sustained overload ({sustainedInfo.consecutiveWeeks}w)
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-[8px] text-[#71809a]">
                            {employee.department} · {employee.role} · {employee.booked_hours}h booked of {employee.effective_capacity}h effective capacity
                            {deduction > 0 ? ` (-${deduction}h leave/holiday)` : ''}
                          </span>
                        </span>

                        <span className="flex shrink-0 items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-[#fff0f1] px-2 py-1 text-[8px] font-semibold text-[#ea5263]">
                            <AlertTriangle className="size-2.5" />
                            {employee.utilization_percentage === null
                              ? 'No capacity · overbooked'
                              : `${employee.utilization_percentage.toFixed(1)}%`}
                          </span>

                          <span className="inline-flex items-center gap-0.5 text-[9px] font-medium text-[#2868e8]">
                            View alert
                            <ChevronRight className="size-3" />
                          </span>
                        </span>
                      </Link>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>
        </div>
      </div>

      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}