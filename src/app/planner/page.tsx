'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, ArrowRight, ChevronDown, Pencil, Plus, Trash2, Users } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import {
  Modal,
  Toast,
  cardCls,
  inputCls,
  labelCls,
  primaryBtn,
  secondaryBtn,
} from '@/components/modal'
import { cn } from '@/lib/utils'

type Employee = {
  id: number
  name: string
  role: string
  department: string
  weekly_capacity: number
  capacity_by_week: Array<{
    week_start: string
    effective_capacity: number
    booked_hours: number
    available_hours: number
    overallocated_hours: number
  }>
  skills?: string[]
}

type Project = {
  id: number
  name: string
}

type Allocation = {
  id: number
  employee_id: number
  project_id: number
  project_name?: string
  allocation_hours: number
  week_start: string
}

type Week = {
  date: string
  label: string
}

function roundHours(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.round((value + Number.EPSILON) * 100) / 100
}

function formatHours(value: number): string {
  return String(roundHours(value))
}

function getWeeks(): Week[] {
  const monday = new Date()
  const day = monday.getDay()
  monday.setDate(monday.getDate() - ((day + 6) % 7))
  monday.setHours(0, 0, 0, 0)

  return Array.from({ length: 5 }, (_, index) => {
    const date = new Date(monday)
    date.setDate(monday.getDate() + index * 7)

    const dateString = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, '0'),
      String(date.getDate()).padStart(2, '0'),
    ].join('-')

    return {
      date: dateString,
      label: date.toLocaleDateString('en-GB', {
        day: '2-digit',
        month: 'short',
      }),
    }
  })
}

function getWeeksSnapshot() {
  return JSON.stringify(getWeeks())
}

function getServerWeeksSnapshot() {
  return '[]'
}

function subscribeToWeeks() {
  return () => {}
}

function subscribeToLocation(callback: () => void) {
  window.addEventListener('popstate', callback)
  return () => window.removeEventListener('popstate', callback)
}

function getLocationSnapshot() {
  return window.location.search
}

function getServerLocationSnapshot() {
  return ''
}

function getOptionLabel(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number') return String(value)

  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>
    const label =
      item.name ??
      item.label ??
      item.skill ??
      item.department ??
      item.skill_name ??
      item.department_name ??
      item.title

    if (typeof label === 'string' || typeof label === 'number') {
      return String(label).trim()
    }
  }

  return ''
}

function tone(pct: number) {
  if (pct > 100) return 'bg-[#fff0f1] text-[#ea5263] border-[#fde0e3]'
  if (pct >= 90) return 'bg-[#fff7e8] text-[#d38a12] border-[#fdebc8]'
  return 'bg-[#e8fbf2] text-[#0f9a6b] border-[#cdf3e1]'
}

function Select({
  value,
  onChange,
  options,
  label,
}: {
  value: string
  onChange: (value: string) => void
  options: string[]
  label: string
}) {
  return (
    <label className="relative w-full sm:w-[140px]">
      <span className="sr-only">{label}</span>
      <select
        className={cn(inputCls, 'appearance-none pr-7')}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      >
        {options.map((option, index) => (
          <option key={`${index}-${option}`} value={option}>
            {option}
          </option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
    </label>
  )
}

export default function PlannerPage() {
  const { can } = useWorkspacePermissions()

  const weeksSnapshot = useSyncExternalStore(
    subscribeToWeeks,
    getWeeksSnapshot,
    getServerWeeksSnapshot,
  )

  const weeks = useMemo(
    () => JSON.parse(weeksSnapshot) as Week[],
    [weeksSnapshot],
  )

  const locationSearch = useSyncExternalStore(
    subscribeToLocation,
    getLocationSnapshot,
    getServerLocationSnapshot,
  )

  const [employees, setEmployees] = useState<Employee[]>([])
  const [projects, setProjects] = useState<Project[]>([])
  const [allocations, setAllocations] = useState<Allocation[]>([])
  const [team, setTeam] = useState('All teams')
  const [skill, setSkill] = useState('All skills')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [editingAllocationId, setEditingAllocationId] = useState<number | null>(null)
  const [rangeMode, setRangeMode] = useState(false)
  const [rangeDates, setRangeDates] = useState({ start: '', end: '' })
  const [previewMessage, setPreviewMessage] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewTone, setPreviewTone] = useState<'success' | 'warning' | 'error'>('success')
  const [bookingError, setBookingError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)

  const [open, setOpen] = useState(false)
  const [cell, setCell] = useState<{
    person: Employee
    week: number
  } | null>(null)

  const [toast, setToast] = useState<string | null>(null)

  const focus = useMemo(() => {
    const params = new URLSearchParams(locationSearch)
    const id = Number(params.get('employee_id'))

    return Number.isInteger(id) && id > 0
      ? { employeeId: id, week: params.get('week') }
      : null
  }, [locationSearch])

  const focusHandled = useRef(false)

  const [form, setForm] = useState({
    employee_id: '',
    project_id: '',
    week: 0,
    hours: '',
  })

  useEffect(() => {
    if (!focus || focusHandled.current || loading || weeks.length === 0 || employees.length === 0) return

    focusHandled.current = true

    const person = employees.find(
      (employee) => employee.id === focus.employeeId,
    )

    if (!person) return

    const weekIndex = focus.week
      ? weeks.findIndex((week) => week.date === focus.week)
      : -1

    requestAnimationFrame(() => {
      if (weekIndex >= 0) setCell({ person, week: weekIndex })

      document
        .getElementById(`planner-row-${person.id}`)
        ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    })
  }, [focus, loading, weeks, employees])

  useEffect(() => {
    let cancelled = false

    async function loadPlanner() {
      try {
        setLoading(true)
        setError(null)

        const [employeeResponse, projectResponse, allocationResponse] =
          await Promise.all([
            fetch(`/api/employees?week_starts=${weeks.map((week) => week.date).join(',')}`),
            fetch('/api/projects'),
            fetch('/api/allocations'),
          ])

        const [employeeData, projectData, allocationData] =
          await Promise.all([
            employeeResponse.json(),
            projectResponse.json(),
            allocationResponse.json(),
          ])

        if (
          !employeeResponse.ok ||
          !employeeData.success ||
          !projectResponse.ok ||
          !projectData.success ||
          !allocationResponse.ok ||
          !allocationData.success
        ) {
          throw new Error(
            employeeData.message ||
              projectData.message ||
              allocationData.message ||
              'Unable to load planner data',
          )
        }

        if (cancelled) return

        const normalizedEmployees: Employee[] = employeeData.employees.map(
          (rawEmployee: Record<string, unknown>) => ({
            id: Number(rawEmployee.id),
            name: getOptionLabel(rawEmployee.name),
            role: getOptionLabel(rawEmployee.role),
            department: getOptionLabel(rawEmployee.department),
            weekly_capacity: Number(rawEmployee.weekly_capacity) || 0,
            capacity_by_week: Array.isArray(rawEmployee.capacity_by_week)
              ? rawEmployee.capacity_by_week.map((snapshot) => {
                  const week = snapshot as Record<string, unknown>

                  return {
                    week_start: String(week.week_start).slice(0, 10),
                    effective_capacity: roundHours(Number(week.effective_capacity)),
                    booked_hours: roundHours(Number(week.booked_hours)),
                    available_hours: roundHours(Number(week.available_hours)),
                    overallocated_hours: roundHours(Number(week.overallocated_hours)),
                  }
                })
              : [],
            skills: Array.isArray(rawEmployee.skills)
              ? rawEmployee.skills
                  .map((item: unknown) => getOptionLabel(item))
                  .filter(Boolean)
              : [],
          }),
        )

        const normalizedProjects: Project[] = projectData.projects.map(
          (rawProject: Record<string, unknown>) => ({
            id: Number(rawProject.id),
            name: getOptionLabel(rawProject.name),
          }),
        )

        setEmployees(normalizedEmployees)
        setProjects(normalizedProjects)

        setAllocations(
          allocationData.allocations.map((allocation: Allocation) => ({
            ...allocation,
            employee_id: Number(allocation.employee_id),
            project_id: Number(allocation.project_id),
            allocation_hours: Number(allocation.allocation_hours),
            week_start: String(allocation.week_start).slice(0, 10),
          })),
        )
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Something went wrong',
          )
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    loadPlanner()

    return () => {
      cancelled = true
    }
  }, [refreshKey, weeksSnapshot, weeks])

  const teams = useMemo(
    () => [
      'All teams',
      ...Array.from(new Set(employees.map((employee) => employee.department))),
    ],
    [employees],
  )

  const skills = useMemo(
    () => [
      'All skills',
      ...Array.from(
        new Set(employees.flatMap((employee) => employee.skills || [])),
      ),
    ],
    [employees],
  )

  const filtered = useMemo(
    () =>
      employees.filter((employee) => {
        const teamMatches =
          team === 'All teams' || employee.department === team

        const skillMatches =
          skill === 'All skills' ||
          (employee.skills || []).includes(skill)

        return teamMatches && skillMatches
      }),
    [employees, team, skill],
  )

  function getBookedHours(employeeId: number, weekDate: string) {
    const total = allocations
      .filter(
        (allocation) =>
          allocation.employee_id === employeeId &&
          allocation.week_start === weekDate,
      )
      .reduce(
        (sum, allocation) => sum + allocation.allocation_hours,
        0,
      )

    return roundHours(total)
  }

  function getEffectiveCapacity(employee: Employee, weekDate: string) {
    const capacity = employee.capacity_by_week.find(
      (week) => week.week_start === weekDate,
    )?.effective_capacity ?? employee.weekly_capacity

    return roundHours(capacity)
  }

  function getOverallocatedHours(employee: Employee, weekDate: string) {
    const snapshotOverallocated = employee.capacity_by_week.find(
      (week) => week.week_start === weekDate,
    )?.overallocated_hours

    if (snapshotOverallocated !== undefined) {
      return roundHours(snapshotOverallocated)
    }

    return roundHours(
      Math.max(
        0,
        getBookedHours(employee.id, weekDate) - employee.weekly_capacity,
      ),
    )
  }

  const overloadedIds = new Set(
    employees
      .filter((employee) =>
        weeks.some(
          (week) => getOverallocatedHours(employee, week.date) > 0,
        ),
      )
      .map((employee) => employee.id),
  )

  async function book() {
    const employeeId = Number(form.employee_id)
    const projectId = Number(form.project_id)
    const hours = Number(form.hours)
    const week = weeks[form.week]

    setBookingError(null)

    if (
      !employeeId ||
      !projectId ||
      (!rangeMode && !week) ||
      !Number.isFinite(hours) ||
      hours <= 0 ||
      (rangeMode &&
        (!rangeDates.start ||
          !rangeDates.end ||
          rangeDates.end < rangeDates.start))
    ) {
      setBookingError('Please enter valid allocation details.')
      return
    }

    try {
      setSaving(true)

      const payload = {
        employee_id: employeeId,
        project_id: projectId,
        allocation_hours: hours,
          ...(editingAllocationId ? { exclude_allocation_id: editingAllocationId } : {}),
        ...(rangeMode
          ? { start_date: rangeDates.start, end_date: rangeDates.end }
          : { week_start: week!.date }),
      }

      const response = await fetch(
        editingAllocationId
          ? `/api/allocations/${editingAllocationId}`
          : '/api/allocations',
        {
          method: editingAllocationId ? 'PUT' : 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
      )

      const data = await response.json()

      if (!response.ok || !data.success) {
        const errMsg =
          response.status === 409
            ? `Capacity conflict (409): ${data.message || 'Requested hours exceed available weekly capacity.'}`
            : data.message || 'Allocation could not be saved.'
        setBookingError(errMsg)
        setToast(errMsg)
        return
      }

      setOpen(false)
      setCell(null)
      setEditingAllocationId(null)
      setBookingError(null)
      setRangeMode(false)
      setRangeDates({ start: '', end: '' })

      const saveWarnings = Array.isArray(data.warnings)
        ? data.warnings.filter((item: unknown) => typeof item === 'string')
        : []

      setToast(
        saveWarnings.length
          ? `${editingAllocationId ? 'Allocation updated.' : 'Allocation saved.'} ${saveWarnings.join(' ')}`
          : editingAllocationId
            ? 'Allocation updated successfully.'
            : 'Allocation saved successfully.',
      )

      setRefreshKey((previous) => previous + 1)
    } catch (err) {
      const fallback =
        err instanceof Error ? err.message : 'Could not save allocation.'
      setBookingError(fallback)
      setToast(fallback)
    } finally {
      setSaving(false)
    }
  }

  const previewBooking = useCallback(async (isAuto = false) => {
    const employeeId = Number(form.employee_id)
    const projectId = Number(form.project_id)
    const hours = Number(form.hours)
    const week = weeks[form.week]

    if (
      !employeeId ||
      !projectId ||
      (!rangeMode && !week) ||
      !Number.isFinite(hours) ||
      hours <= 0
    ) {
      if (!isAuto) {
        setPreviewTone('error')
        setPreviewMessage(
          'Select a person and project, choose a week, and enter allocation hours greater than zero.',
        )
      }
      return
    }

    if (hours > 40) {
      setPreviewTone('error')
      setPreviewMessage('Allocation hours cannot exceed 40 hours per week.')
      return
    }

    if (
      rangeMode &&
      (!rangeDates.start ||
        !rangeDates.end ||
        rangeDates.end < rangeDates.start)
    ) {
      if (!isAuto) {
        setPreviewTone('error')
        setPreviewMessage('Enter a valid start and end date before previewing.')
      }
      return
    }

    if (!isAuto) setPreviewMessage(null)
    setPreviewLoading(true)

    try {
      const response = await fetch('/api/allocations/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_id: employeeId,
          project_id: projectId,
          allocation_hours: hours,
          ...(editingAllocationId ? { exclude_allocation_id: editingAllocationId } : {}),
          ...(rangeMode
            ? { start_date: rangeDates.start, end_date: rangeDates.end }
            : { week_start: week!.date }),
        }),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok || !data.success) {
        throw new Error(
          data.message || `Capacity preview failed (HTTP ${response.status}).`,
        )
      }

      const weeklyChecks = Array.isArray(data.weeks)
        ? (data.weeks as Array<Record<string, unknown>>)
        : []

      const allowed = Boolean(data.can_allocate)

      const warnings = Array.isArray(data.warnings)
        ? (data.warnings.filter(
            (item: unknown) => typeof item === 'string',
          ) as string[])
        : []

      setPreviewTone(
        allowed && warnings.length === 0 ? 'success' : 'warning',
      )

      const warningText = warnings.length
        ? `\nProject date warning: ${warnings.join(' ')}`
        : ''

      if (weeklyChecks.length > 1) {
        const details = weeklyChecks
          .map((check) => {
            const weekLabel = String(check.week_start ?? 'Week')
            const available = roundHours(Number(check.available_hours ?? 0))
            const requested = roundHours(Number(check.requested_hours ?? hours))

            return `${weekLabel}: ${formatHours(available)}h available, ${formatHours(requested)}h requested — ${Boolean(check.can_allocate) ? 'OK' : 'over capacity'}`
          })
          .join('\n')

        setPreviewMessage(
          `${allowed ? 'Capacity is available for every selected week.' : 'The requested allocation exceeds capacity in one or more weeks.'}\n${details}${warningText}`,
        )
      } else {
        const check = weeklyChecks[0] ?? data
        const available = roundHours(Number(check.available_hours ?? data.available_hours ?? 0))
        const effective = roundHours(Number(check.effective_capacity ?? data.effective_capacity ?? 0))
        const booked = roundHours(Number(check.current_hours ?? data.already_booked ?? 0))
        const deduction = roundHours(Number(check.leave_holiday_deduction ?? data.leave_holiday_deduction ?? 0))
        const requested = roundHours(Number(check.requested_hours ?? data.requested_hours ?? hours))

        setPreviewMessage(
          `${allowed ? 'Capacity available — this allocation can be booked.' : 'Not enough capacity — exceeds weekly limit.'}\n` +
            `Requested: ${formatHours(requested)}h · Already booked: ${formatHours(booked)}h · Leave/holiday deduction: ${formatHours(deduction)}h · Effective capacity: ${formatHours(effective)}h · Available before booking: ${formatHours(available)}h${warningText}`,
        )
      }
    } catch (previewError) {
      setPreviewTone('error')
      setPreviewMessage(
        previewError instanceof Error
          ? previewError.message
          : 'Could not preview allocation. Please try again.',
      )
    } finally {
      setPreviewLoading(false)
    }
  }, [form.employee_id, form.project_id, form.hours, form.week, rangeMode, rangeDates.start, rangeDates.end, weeks, editingAllocationId])

  useEffect(() => {
    if (!open || !can('allocations.manage')) return
    const hours = Number(form.hours)
    if (!form.employee_id || !form.project_id || !Number.isFinite(hours) || hours <= 0) return

    const timer = window.setTimeout(() => {
      void previewBooking(true)
    }, 350)

    return () => window.clearTimeout(timer)
  }, [open, can, form.employee_id, form.project_id, form.week, form.hours, rangeMode, rangeDates.start, rangeDates.end, previewBooking])

  function openBookingFor(person: Employee, week: number) {
    setEditingAllocationId(null)
    setRangeMode(false)
    setRangeDates({ start: '', end: '' })
    setBookingError(null)

    setForm({
      employee_id: String(person.id),
      project_id: projects.length ? String(projects[0].id) : '',
      week,
      hours: '',
    })

    setPreviewMessage(null)
    setCell(null)
    setOpen(true)
  }

  function editAllocation(allocation: Allocation) {
    const employee = employees.find(
      (item) => item.id === allocation.employee_id,
    )

    const week = weeks.findIndex(
      (item) => item.date === allocation.week_start,
    )

    if (!employee || week < 0) return

    setEditingAllocationId(allocation.id)
    setRangeMode(false)
    setBookingError(null)

    setForm({
      employee_id: String(allocation.employee_id),
      project_id: String(allocation.project_id),
      week,
      hours: String(allocation.allocation_hours),
    })

    setPreviewMessage(null)
    setCell(null)
    setOpen(true)
  }

  async function deleteAllocation(allocation: Allocation) {
    if (!window.confirm('Delete this allocation?')) return

    try {
      const response = await fetch(
        `/api/allocations/${allocation.id}`,
        { method: 'DELETE' },
      )

      const data = await response.json()

      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Allocation could not be deleted.')
      }

      setToast('Allocation deleted successfully.')
      setCell(null)
      setRefreshKey((previous) => previous + 1)
    } catch (deleteError) {
      setToast(
        deleteError instanceof Error
          ? deleteError.message
          : 'Could not delete allocation.',
      )
    }
  }

  return (
    <AppShell active="Planner">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">
              Capacity planner
            </h1>
            <p className="mt-1 text-[11px] text-[#71809a]">
              See team load across the next five weeks and resolve conflicts early.
            </p>
          </div>

          <button
            className={primaryBtn}
            onClick={() => {
              setForm({
                employee_id: employees.length ? String(employees[0].id) : '',
                project_id: projects.length ? String(projects[0].id) : '',
                week: 0,
                hours: '',
              })
              setEditingAllocationId(null)
              setBookingError(null)
              setPreviewMessage(null)
              setRangeMode(false)
              setRangeDates({ start: '', end: '' })
              setOpen(true)
            }}
            disabled={
              loading ||
              weeks.length === 0 ||
              employees.length === 0 ||
              projects.length === 0
            }
          >
            <Plus className="size-3.5" />
            Book allocation
          </button>
        </div>

        <section className={cn(cardCls, 'mt-6 p-0')}>
          <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-col gap-2 sm:flex-row">
              <Select
                label="Team"
                value={team}
                onChange={setTeam}
                options={teams}
              />
              <Select
                label="Skill"
                value={skill}
                onChange={setSkill}
                options={skills}
              />
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
              {!loading && !error && (
                <Link
                  href="/capacity/alerts"
                  className={cn(
                    'inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[10px] font-medium transition-colors',
                    overloadedIds.size > 0
                      ? 'border-[#fde0e3] bg-[#fff0f1] text-[#ea5263] hover:bg-[#ffe3e6]'
                      : 'border-[#e8edf4] bg-white text-[#3b4f70] hover:bg-[#f5f7fb]',
                  )}
                >
                  <AlertTriangle className="size-3" />
                  {overloadedIds.size} overloaded · View all alerts
                  <ArrowRight className="size-3" />
                </Link>
              )}

              <ul className="flex gap-4 text-[9px] text-[#71809a]" aria-label="Legend">
                <li className="flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-[#11a875]" />
                  Under 90%
                </li>
                <li className="flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-[#e49a1b]" />
                  90–100%
                </li>
                <li className="flex items-center gap-1.5">
                  <span className="size-1.5 rounded-full bg-[#ea5263]" />
                  Over 100%
                </li>
              </ul>
            </div>
          </div>

          {loading || weeks.length === 0 ? (
            <p className="border-t border-[#e8edf4] px-4 py-12 text-center text-sm text-[#71809a]">
              Loading planner data...
            </p>
          ) : error ? (
            <p className="border-t border-[#e8edf4] px-4 py-12 text-center text-sm text-red-600">
              {error}
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-t border-[#e8edf4] text-left">
                <thead className="bg-[#f7f9fc]">
                  <tr>
                    <th className="w-[170px] px-4 py-2.5 text-[9px] font-medium text-[#3b4f70]">
                      Person
                    </th>

                    {weeks.map((week, index) => (
                      <th
                        key={week.date}
                        className="border-l border-[#e8edf4] px-2 py-2.5 text-center"
                      >
                        <span className="block text-[9px] font-medium text-[#3b4f70]">
                          {week.label}
                        </span>

                        {index === 0 && (
                          <span className="block text-[7px] font-bold uppercase tracking-[.08em] text-[#2868e8]">
                            This week
                          </span>
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody>
                  {filtered.map((person) => (
                    <tr
                      key={person.id}
                      id={`planner-row-${person.id}`}
                      className={cn(
                        'border-t border-[#e8edf4]',
                        focus?.employeeId === person.id && 'bg-[#f5f9ff]',
                      )}
                    >
                      <td className="px-4 py-1.5">
                        <div className="flex items-center gap-2.5">
                          <span className="grid size-7 place-items-center rounded-full bg-[#edf4ff] text-[8px] font-bold text-[#2868e8]">
                            {person.name
                              .split(' ')
                              .map((part) => part[0])
                              .slice(0, 2)
                              .join('')
                              .toUpperCase()}
                          </span>

                          <span>
                            <span className="block text-[11px] font-semibold text-[#102a55]">
                              {person.name}
                            </span>

                            <span className="block text-[8px] text-[#2868e8]">
                              {person.role}
                            </span>

                            {overloadedIds.has(person.id) && (
                              <Link
                                href={`/capacity/alerts?employee_id=${person.id}`}
                                className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-[#fff0f1] px-1.5 py-0.5 text-[7px] font-semibold text-[#ea5263] hover:bg-[#ffe3e6]"
                              >
                                <AlertTriangle className="size-2.5" />
                                Overloaded
                              </Link>
                            )}
                          </span>
                        </div>
                      </td>

                      {weeks.map((week, index) => {
                        const hours = getBookedHours(person.id, week.date)
                        const capacity = getEffectiveCapacity(person, week.date)
                        const deduction = roundHours(
                          Math.max(0, person.weekly_capacity - capacity),
                        )

                        const pct = capacity > 0
                          ? (hours / capacity) * 100
                          : hours > 0
                            ? null
                            : 0

                        return (
                          <td key={week.date} className="px-1.5 py-1.5">
                            <button
                              disabled={!can('allocations.manage')}
                              onClick={() => setCell({ person, week: index })}
                              aria-label={`${person.name}, week of ${week.label}: ${pct === null ? 'no available capacity' : `${pct.toFixed(1)}%`}, ${formatHours(hours)} hours${deduction > 0 ? `, minus ${formatHours(deduction)} hours leave or holiday` : ''}`}
                              className={cn(
                                'w-full rounded-md border py-2 text-center transition hover:brightness-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dce8ff]',
                                tone(pct ?? 101),
                              )}
                            >
                              <span className="block text-[11px] font-semibold">
                                {pct === null ? 'Over 100%' : `${pct.toFixed(1)}%`}
                              </span>

                              <span className="block text-[8px] opacity-80">
                                {formatHours(hours)}h / {formatHours(capacity)}h
                              </span>

                              {deduction > 0 && (
                                <span
                                  title={`Base ${formatHours(person.weekly_capacity)}h minus ${formatHours(deduction)}h leave/holiday`}
                                  className="mt-0.5 inline-block rounded bg-black/5 px-1 py-0.2 text-[7px] font-medium opacity-90"
                                >
                                  -{formatHours(deduction)}h leave/holiday
                                </span>
                              )}
                            </button>
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>

              {filtered.length === 0 && (
                <div className="flex flex-col items-center gap-2 border-t border-[#e8edf4] px-4 py-10 text-center">
                  <Users className="size-5 text-[#a7b1c1]" />

                  <p className="text-[11px] font-medium text-[#102a55]">
                    No people match these filters
                  </p>

                  <button
                    className="text-[10px] font-medium text-[#2868e8] hover:underline"
                    onClick={() => {
                      setTeam(teams[0])
                      setSkill(skills[0])
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      <Modal
        open={!!cell}
        onClose={() => setCell(null)}
        title={cell ? `${cell.person.name} · ${weeks[cell.week].label}` : ''}
        description={cell?.person.role}
        footer={
          <>
            <button className={secondaryBtn} onClick={() => setCell(null)}>
              Close
            </button>

            {cell &&
              getOverallocatedHours(cell.person, weeks[cell.week].date) > 0 && (
                <Link
                  href={`/capacity/alerts?employee_id=${cell.person.id}`}
                  className={secondaryBtn}
                >
                  View alert
                </Link>
              )}

            {cell && can('allocations.manage') && (
              <button
                className={primaryBtn}
                onClick={() => openBookingFor(cell.person, cell.week)}
              >
                Book allocation
              </button>
            )}
          </>
        }
      >
        {cell && (() => {
          const hours = getBookedHours(
            cell.person.id,
            weeks[cell.week].date,
          )

          const capacity = getEffectiveCapacity(
            cell.person,
            weeks[cell.week].date,
          )

          const deduction = roundHours(
            Math.max(0, cell.person.weekly_capacity - capacity),
          )

          const available = roundHours(capacity - hours)

          const cellAllocations = allocations.filter(
            (allocation) =>
              allocation.employee_id === cell.person.id &&
              allocation.week_start === weeks[cell.week].date,
          )

          return (
            <div className="space-y-4">
              {deduction > 0 && (
                <div className="rounded-md border border-[#f4d9a8] bg-[#fff8e9] px-3 py-2 text-[10px] text-[#8b5a08]">
                  Effective capacity reduced by <strong>{formatHours(deduction)}h</strong> due to approved leave or holiday (base {formatHours(cell.person.weekly_capacity)}h → {formatHours(capacity)}h).
                </div>
              )}

              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  { label: 'Booked', value: `${formatHours(hours)}h` },
                  { label: 'Effective capacity', value: `${formatHours(capacity)}h` },
                  {
                    label: available < 0 ? 'Over by' : 'Available',
                    value: `${formatHours(Math.abs(available))}h`,
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-lg bg-[#f7f9fc] px-2 py-3"
                  >
                    <p className="text-[9px] text-[#71809a]">
                      {item.label}
                    </p>

                    <p
                      className={cn(
                        'mt-1 text-[14px] font-semibold',
                        item.label === 'Over by'
                          ? 'text-[#ea5263]'
                          : 'text-[#102a55]',
                      )}
                    >
                      {item.value}
                    </p>
                  </div>
                ))}
              </div>

              <div>
                <h3 className="mb-2 text-[10px] font-semibold text-[#102a55]">
                  Project allocations
                </h3>

                {cellAllocations.length === 0 ? (
                  <p className="text-[10px] text-[#71809a]">
                    No allocations for this week.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#e8edf4]">
                    {cellAllocations.map((allocation) => (
                      <li
                        key={allocation.id}
                        className="flex items-center justify-between gap-3 py-2"
                      >
                        <span className="text-[10px] text-[#3b4f70]">
                          {allocation.project_name || `Project ${allocation.project_id}`}
                          {' · '}
                          {formatHours(allocation.allocation_hours)}h
                        </span>

                        {can('allocations.manage') && (
                          <span className="flex items-center gap-1">
                            <button
                              type="button"
                              aria-label="Edit allocation"
                              className="rounded p-1 text-[#2868e8] hover:bg-[#edf4ff]"
                              onClick={() => editAllocation(allocation)}
                            >
                              <Pencil className="size-3" />
                            </button>

                            <button
                              type="button"
                              aria-label="Delete allocation"
                              className="rounded p-1 text-[#ea5263] hover:bg-[#fff0f1]"
                              onClick={() => void deleteAllocation(allocation)}
                            >
                              <Trash2 className="size-3" />
                            </button>
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )
        })()}
      </Modal>

      <Modal
        open={open && can('allocations.manage')}
        onClose={() => {
          setOpen(false)
          setEditingAllocationId(null)
          setBookingError(null)
        }}
        title={editingAllocationId ? 'Edit allocation' : 'Book allocation'}
        description={
          editingAllocationId
            ? 'Update the saved project allocation.'
            : 'Reserve hours for a person on a project.'
        }
        footer={
          <>
            <button
              className={secondaryBtn}
              onClick={() => {
                setOpen(false)
                setBookingError(null)
              }}
              disabled={saving}
            >
              Cancel
            </button>

            <button
              className={primaryBtn}
              onClick={book}
              disabled={
                saving ||
                !form.employee_id ||
                !form.project_id ||
                !Number.isFinite(Number(form.hours)) ||
                Number(form.hours) <= 0 ||
                Number(form.hours) > 40 ||
                (rangeMode
                  ? !rangeDates.start ||
                    !rangeDates.end ||
                    rangeDates.end < rangeDates.start
                  : !weeks[form.week])
              }
            >
              {saving
                ? 'Saving...'
                : editingAllocationId
                  ? 'Save changes'
                  : 'Book'}
            </button>
          </>
        }
      >
        <div className="space-y-3">
          {bookingError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[#f4c7cc] bg-[#fff1f2] px-3 py-2 text-[11px] leading-5 text-[#a72838]"
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>{bookingError}</span>
            </div>
          )}

          <div>
            <label htmlFor="ba-person" className={labelCls}>
              Person
            </label>

            <select
              id="ba-person"
              className={inputCls}
              value={form.employee_id}
              onChange={(e) => {
                setForm({ ...form, employee_id: e.target.value })
                setPreviewMessage(null)
                setBookingError(null)
              }}
            >
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="ba-project" className={labelCls}>
              Project
            </label>

            <select
              id="ba-project"
              className={inputCls}
              value={form.project_id}
              onChange={(e) => {
                setForm({ ...form, project_id: e.target.value })
                setPreviewMessage(null)
                setBookingError(null)
              }}
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>
                  {project.name}
                </option>
              ))}
            </select>
          </div>

          {!editingAllocationId && (
            <label className="flex items-center gap-2 text-[10px] text-[#3b4f70]">
              <input
                type="checkbox"
                checked={rangeMode}
                onChange={(event) => {
                  setRangeMode(event.target.checked)
                  setPreviewMessage(null)
                  setBookingError(null)
                }}
              />
              Allocate across a date range
            </label>
          )}

          <div className="grid grid-cols-2 gap-2">
            {rangeMode ? (
              <>
                <div>
                  <label htmlFor="ba-start-date" className={labelCls}>
                    Start date
                  </label>

                  <input
                    id="ba-start-date"
                    type="date"
                    className={inputCls}
                    value={rangeDates.start}
                    onChange={(event) => {
                      setRangeDates({
                        ...rangeDates,
                        start: event.target.value,
                      })
                      setPreviewMessage(null)
                      setBookingError(null)
                    }}
                  />
                </div>

                <div>
                  <label htmlFor="ba-end-date" className={labelCls}>
                    End date
                  </label>

                  <input
                    id="ba-end-date"
                    type="date"
                    className={inputCls}
                    value={rangeDates.end}
                    onChange={(event) => {
                      setRangeDates({
                        ...rangeDates,
                        end: event.target.value,
                      })
                      setPreviewMessage(null)
                      setBookingError(null)
                    }}
                  />
                </div>
              </>
            ) : (
              <div>
                <label htmlFor="ba-week" className={labelCls}>
                  Week
                </label>

                <select
                  id="ba-week"
                  className={inputCls}
                  value={form.week}
                  onChange={(e) => {
                    setForm({ ...form, week: Number(e.target.value) })
                    setPreviewMessage(null)
                    setBookingError(null)
                  }}
                  disabled={Boolean(editingAllocationId)}
                >
                  {weeks.map((week, index) => (
                    <option key={week.date} value={index}>
                      {week.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label htmlFor="ba-hours" className={labelCls}>
                {rangeMode ? 'Hours per full week' : 'Hours'}
              </label>

              <input
                id="ba-hours"
                type="number"
                min={0.25}
                max={40}
                step={0.25}
                className={inputCls}
                value={form.hours}
                onChange={(e) => {
                  setForm({ ...form, hours: e.target.value })
                  setPreviewMessage(null)
                  setBookingError(null)
                }}
              />
            </div>

            <div className="col-span-2 space-y-2">
              <button
                type="button"
                className={secondaryBtn}
                onClick={() => void previewBooking(false)}
                disabled={saving || previewLoading}
              >
                {previewLoading ? 'Checking capacity…' : 'Preview capacity'}
              </button>

              {previewMessage && (
                <div
                  role="status"
                  aria-live="polite"
                  className={cn(
                    'w-full whitespace-pre-line rounded-md border px-3 py-2 text-[11px] leading-5',
                    previewTone === 'success' &&
                      'border-[#bfead7] bg-[#effbf5] text-[#08764f]',
                    previewTone === 'warning' &&
                      'border-[#f4d9a8] bg-[#fff8e9] text-[#8b5a08]',
                    previewTone === 'error' &&
                      'border-[#f4c7cc] bg-[#fff1f2] text-[#a72838]',
                  )}
                >
                  {previewMessage}
                </div>
              )}
            </div>
          </div>
        </div>
      </Modal>

      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}