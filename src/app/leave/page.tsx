'use client'

import Link from 'next/link'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ArrowLeft, ArrowRight, ChevronDown, Plus, Search, X } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { requiresEmployeeProfile } from '@/lib/roles'
import { Toast, primaryBtn, secondaryBtn } from '@/components/modal'
import { AddLeaveModal } from '@/components/leave/add-leave-modal'
import { LeaveDetailModal } from '@/components/leave/leave-detail-modal'
import { statusPillCls } from '@/components/leave/status'
import { formatDate, type LeaveStatus, type LeaveType } from '@/lib/people-data'
import {
  deleteLeave,
  fetchCurrentUser,
  fetchHolidays,
  fetchLeaveRequests,
  formatDays,
  formatShortRange,
  deleteHoliday,
  leaveStatuses,
  leaveTypeLabel,
  leaveTypes,
  saveHoliday,
  todayISO,
  updateLeaveStatus,
  type Holiday,
  type LeaveRequest,
} from '@/lib/leave-data'
import { cn } from '@/lib/utils'

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
]
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
const MAX_CHIPS = 2
const TABLE_PREVIEW = 8

type Cell = { iso: string; day: number; inMonth: boolean; weekend: boolean }

function buildGrid(year: number, month: number): Cell[] {
  const first = new Date(Date.UTC(year, month, 1))
  const lead = (first.getUTCDay() + 6) % 7 // Monday-first
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  const rows = Math.ceil((lead + daysInMonth) / 7)
  const cells: Cell[] = []
  for (let i = 0; i < rows * 7; i++) {
    const d = new Date(Date.UTC(year, month, 1 - lead + i))
    cells.push({
      iso: d.toISOString().slice(0, 10),
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === month,
      weekend: i % 7 >= 5,
    })
  }
  return cells
}

const chipCls: Record<LeaveStatus, string> = {
  Approved: 'bg-white text-[#2868e8]',
  Pending: 'bg-[#fff4e0] text-[#b36b00]',
  Rejected: 'bg-[#fff0f1] text-[#ea5263] line-through',
}

const selectCls =
  'h-8 appearance-none rounded-md border border-[#e8edf4] bg-white pl-3 pr-7 text-[11px] text-[#19315b] outline-none focus:ring-2 focus:ring-[#dce8ff]'

function LeaveScreen() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const requestParam = searchParams.get('request')

  const [requests, setRequests] = useState<LeaveRequest[]>([])
  const [holidays, setHolidays] = useState<Holiday[]>([])
  const [user, setUser] = useState<Awaited<ReturnType<typeof fetchCurrentUser>> | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState('Something went wrong while loading leave data.')

  const [month, setMonth] = useState({ y: 2026, m: 10 })
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'All' | LeaveStatus>('All')
  const [typeFilter, setTypeFilter] = useState<'All' | LeaveType>('All')

  const [adding, setAdding] = useState(false)
  const [selectedUid, setSelectedUid] = useState<string | null>(null)
  const [busyUid, setBusyUid] = useState<string | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [holidayForm, setHolidayForm] = useState<{
    id: number | null
    name: string
    date: string
    hoursPerDay: string
  } | null>(null)
  const [holidayBusy, setHolidayBusy] = useState(false)
  const closeToast = useCallback(() => setToast(null), [])

  // Open on the current month (set after mount so server and client markup match).
  useEffect(() => {
    const t = new Date()
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Keep the server-rendered calendar month deterministic.
    setMonth({ y: t.getFullYear(), m: t.getMonth() })
  }, [])

  const refresh = useCallback(async () => {
    try {
      const [currentUser, leaveData, holidayData, permissionResponse] = await Promise.all([
        fetchCurrentUser(),
        fetchLeaveRequests(),
        fetchHolidays(),
        fetch('/api/me/permissions', { cache: 'no-store' }),
      ])
      const permissionData = permissionResponse.ok ? await permissionResponse.json() : { permissions: [] }
      setPermissions(Array.isArray(permissionData.permissions) ? permissionData.permissions : [])
      setUser(currentUser)
      setRequests(leaveData)
      setHolidays(holidayData)
      setLoadState('ready')
      return true
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Something went wrong while loading leave data.')
      setLoadState('error')
      return false
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    Promise.all([fetchCurrentUser(), fetchLeaveRequests(), fetchHolidays(), fetch('/api/me/permissions', { cache: 'no-store' })])
      .then(async ([currentUser, leaveData, holidayData, permissionResponse]) => {
        const permissionData = permissionResponse.ok ? await permissionResponse.json() : { permissions: [] }
        if (cancelled) return
        setPermissions(Array.isArray(permissionData.permissions) ? permissionData.permissions : [])
        if (cancelled) return
        setUser(currentUser)
        setRequests(leaveData)
        setHolidays(holidayData)
        setLoadState('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setLoadError(error instanceof Error ? error.message : 'Something went wrong while loading leave data.')
        setLoadState('error')
      })
    return () => {
      cancelled = true
    }
  }, [])

  const canManage = permissions.includes('leave.approve')
  const canManageHolidays = permissions.includes('holidays.manage')
  const canRequestLeave = permissions.includes('leave.request')
  const holidaysByDate = useMemo(
    () => new Map(holidays.map((holiday) => [holiday.date, holiday.name])),
    [holidays],
  )

  const baseFiltered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return requests.filter(
      (r) =>
        (typeFilter === 'All' || r.type === typeFilter) &&
        (!q ||
          r.employeeName.toLowerCase().includes(q) ||
          r.role.toLowerCase().includes(q) ||
          r.team.toLowerCase().includes(q) ||
          r.employeeCode.toLowerCase().includes(q)),
    )
  }, [requests, typeFilter, query])

  const visible = useMemo(
    () => baseFiltered.filter((r) => statusFilter === 'All' || r.status === statusFilter),
    [baseFiltered, statusFilter],
  )
  const pending = useMemo(
    () => baseFiltered.filter((r) => r.status === 'Pending').sort((a, b) => a.from.localeCompare(b.from)),
    [baseFiltered],
  )
  const tableRows = useMemo(() => [...visible].sort((a, b) => b.from.localeCompare(a.from)), [visible])

  const grid = useMemo(() => buildGrid(month.y, month.m), [month])
  const today = todayISO()
  const selected = requests.find((r) => r.uid === selectedUid) ??
    (requestParam ? requests.find((r) => r.leaveId === requestParam) ?? null : null)
  const canWithdraw = !!selected && !!user && permissions.includes('leave.request') && requiresEmployeeProfile(user.role) &&
    selected.employeeId === String(user.employeeId)

  function shiftMonth(delta: number) {
    setMonth(({ y, m }) => {
      const d = new Date(Date.UTC(y, m + delta, 1))
      return { y: d.getUTCFullYear(), m: d.getUTCMonth() }
    })
  }

  async function decide(r: LeaveRequest, status: 'Approved' | 'Rejected'): Promise<boolean> {
    setBusyUid(r.uid)
    try {
      const capacityOverloads = await updateLeaveStatus(r.leaveId, status)
      const reloaded = await refresh()
      const overloadNotice = capacityOverloads.length > 0
        ? ` ${capacityOverloads.length} allocation week(s) are now over capacity; review Capacity Alerts.`
        : ''
      setToast(
        reloaded
          ? `${r.employeeName}'s leave ${status.toLowerCase()}.${overloadNotice}`
          : `${r.employeeName}'s leave was updated, but the list could not be refreshed.${overloadNotice}`,
      )
      return true
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not update the request. Please try again.')
      return false
    } finally {
      setBusyUid(null)
    }
  }

  async function withdrawLeave(r: LeaveRequest) {
    if (!window.confirm('Withdraw this pending leave request?')) return
    setBusyUid(r.uid)
    try {
      await deleteLeave(r.leaveId)
      setSelectedUid(null)
      const reloaded = await refresh()
      setToast(reloaded ? 'Leave request withdrawn.' : 'Leave request withdrawn, but the list could not be refreshed.')
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not withdraw the leave request. Please try again.')
    } finally {
      setBusyUid(null)
    }
  }

  async function savedLeave(from: string) {
    setAdding(false)
    const [year, monthIndex] = from.split('-').map(Number)
    setMonth({ y: year, m: monthIndex - 1 })
    const reloaded = await refresh()
    setToast(reloaded ? 'Leave request submitted.' : 'Leave request submitted. The list could not be refreshed.')
  }

  function leavesOn(iso: string, weekend: boolean) {
    if (weekend) return []
    return visible.filter((r) => r.from <= iso && iso <= r.to)
  }

  async function saveHolidayChanges() {
    if (!holidayForm) return
    const hoursPerDay = Number(holidayForm.hoursPerDay)
    if (!holidayForm.name.trim() || !holidayForm.date || !Number.isFinite(hoursPerDay) ||
        hoursPerDay <= 0 || hoursPerDay > 24) {
      setToast('Enter a holiday name, date, and valid hours per day (up to 24).')
      return
    }

    setHolidayBusy(true)
    try {
      const result = await saveHoliday({
        name: holidayForm.name,
        date: holidayForm.date,
        hoursPerDay,
      }, holidayForm.id ?? undefined)
      const saved = result.holiday
      setHolidays((current) =>
        [...current.filter((holiday) => holiday.id !== saved.id), saved]
          .sort((a, b) => a.date.localeCompare(b.date)),
      )
      setHolidayForm(null)
      const overloadNotice = result.capacityOverloads.length > 0
        ? ` ${result.capacityOverloads.length} allocation week(s) are now over capacity; review Capacity Alerts.`
        : ''
      setToast(`${holidayForm.id === null ? 'Holiday added.' : 'Holiday updated.'}${overloadNotice}`)
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not save the holiday.')
    } finally {
      setHolidayBusy(false)
    }
  }

  async function removeHoliday(holiday: Holiday) {
    if (!window.confirm(`Delete ${holiday.name} on ${formatDate(holiday.date)}?`)) return
    setHolidayBusy(true)
    try {
      const capacityOverloads = await deleteHoliday(holiday.id)
      setHolidays((current) => current.filter((item) => item.id !== holiday.id))
      const overloadNotice = capacityOverloads.length > 0
        ? ` ${capacityOverloads.length} allocation week(s) remain over capacity; review Capacity Alerts.`
        : ''
      setToast(`Holiday deleted.${overloadNotice}`)
      if (holidayForm?.id === holiday.id) setHolidayForm(null)
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not delete the holiday.')
    } finally {
      setHolidayBusy(false)
    }
  }

  const hasFilters = !!(query || statusFilter !== 'All' || typeFilter !== 'All')

  return (
    <AppShell active="Leave and Holidays">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        {/* Header */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[22px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">
              Leave and holidays
            </h1>
            <p className="mt-1 text-[11px] text-[#71809a]">
              {!!user && requiresEmployeeProfile(user.role)
                ? `Your leave requests for ${MONTH_NAMES[month.m]} ${month.y}.`
                : `Team availability for ${MONTH_NAMES[month.m]} ${month.y}.`}
            </p>
          </div>
          {!!user && requiresEmployeeProfile(user.role) && canRequestLeave && (
            <button
              type="button"
              disabled={loadState !== 'ready'}
              onClick={() => setAdding(true)}
              className="inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[#2868e8] px-5 text-[12px] font-medium text-white shadow-[0_2px_6px_rgba(40,104,232,.25)] transition-colors hover:bg-[#225fe2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dce8ff] disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Plus className="size-3.5" />
              Request leave
            </button>
          )}
        </div>

        {/* Filters */}
        <div className="mt-4 flex flex-wrap items-center gap-2" role="search" aria-label="Filter leave">
          <label className="relative min-w-[200px] flex-1 sm:max-w-[260px]">
            <span className="sr-only">Search employees</span>
            <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#8290a5]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search employees"
              className="h-8 w-full rounded-md border border-[#e8edf4] bg-white pl-8 pr-3 text-[11px] outline-none placeholder:text-[#a7b1c1] focus:ring-2 focus:ring-[#dce8ff]"
            />
          </label>
          <label className="relative">
            <span className="sr-only">Status</span>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'All' | LeaveStatus)} className={selectCls}>
              <option value="All">All statuses</option>
              {leaveStatuses.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
          </label>
          <label className="relative">
            <span className="sr-only">Leave type</span>
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'All' | LeaveType)} className={selectCls}>
              <option value="All">All types</option>
              {leaveTypes.map((t) => <option key={t} value={t}>{leaveTypeLabel[t]}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
          </label>
          {hasFilters && (
            <button
              type="button"
              onClick={() => {
                setQuery('')
                setStatusFilter('All')
                setTypeFilter('All')
              }}
              className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[11px] font-medium text-[#2868e8] hover:bg-[#edf4ff]"
            >
              <X className="size-3" />
              Clear filters
            </button>
          )}
        </div>

        {loadState === 'error' ? (
          <div className="mt-4 rounded-xl border border-[#e8edf4] bg-white py-14 text-center shadow-[0_3px_12px_rgba(33,59,95,.04)]">
            <p className="text-[13px] font-medium text-[#102a55]">Could not load leave requests</p>
            <p className="mt-1 text-[11px] text-[#71809a]">{loadError}</p>
            <button
              type="button"
              onClick={refresh}
              className="mt-4 inline-flex h-8 items-center rounded-md bg-[#2868e8] px-4 text-[11px] font-medium text-white hover:bg-[#225fe2]"
            >
              Try again
            </button>
          </div>
        ) : (
          <div className="mt-4 grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]" aria-busy={loadState === 'loading'}>
            {/* Calendar */}
            <section className="rounded-xl border border-[#e8edf4] bg-white p-5 shadow-[0_3px_12px_rgba(33,59,95,.04)]" aria-label="Leave calendar">
              <div className="flex items-center justify-between">
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() => shiftMonth(-1)}
                  className="grid size-8 place-items-center rounded-md border border-[#e8edf4] text-[#102a55] hover:bg-[#f5f7fb]"
                >
                  <ArrowLeft className="size-3.5" />
                </button>
                <h2 className="text-[12px] font-bold text-[#102a55]" aria-live="polite">
                  {MONTH_NAMES[month.m]} {month.y}
                </h2>
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() => shiftMonth(1)}
                  className="grid size-8 place-items-center rounded-md border border-[#e8edf4] text-[#102a55] hover:bg-[#f5f7fb]"
                >
                  <ArrowRight className="size-3.5" />
                </button>
              </div>

              <div className="mt-4 overflow-x-auto">
                <div className="min-w-[560px] overflow-hidden rounded-sm border border-[#e8edf4]">
                  <div className="grid grid-cols-7 bg-white">
                    {WEEKDAYS.map((d) => (
                      <div key={d} className="py-2 text-center text-[8px] font-bold text-[#3e6a87]">{d}</div>
                    ))}
                  </div>
                  <div className="grid grid-cols-7">
                    {grid.map((c) => {
                      const holiday = c.inMonth ? holidaysByDate.get(c.iso) : undefined
                      const leaves = c.inMonth ? leavesOn(c.iso, c.weekend) : []
                      const hasApproved = leaves.some((l) => l.status !== 'Rejected')
                      return (
                        <div
                          key={c.iso}
                          className={cn(
                            'min-h-[56px] border-l border-t border-[#e8edf4] p-2 first:border-l-0 [&:nth-child(7n+1)]:border-l-0',
                            !c.inMonth && 'bg-[#f9fafc]',
                            holiday && 'bg-[#fff7ee]',
                            !holiday && hasApproved && 'bg-[#edf4ff]',
                          )}
                        >
                          {c.inMonth && (
                            <>
                              <span
                                className={cn(
                                  'inline-grid min-w-5 place-items-center text-[11px] font-medium text-[#1f3f9a]',
                                  c.iso === today && 'rounded-full bg-[#2868e8] px-1 text-white',
                                )}
                              >
                                {c.day}
                              </span>
                              <div className="mt-1.5 space-y-1">
                                {holiday && (
                                  <span className="block truncate rounded-[3px] bg-white px-1.5 py-[3px] text-[7px] text-[#2868e8]">
                                    {holiday}
                                  </span>
                                )}
                                {leaves.slice(0, MAX_CHIPS).map((l) => (
                                  <button
                                    key={l.uid}
                                    type="button"
                                    onClick={() => setSelectedUid(l.uid)}
                                    title={`${l.employeeName} · ${leaveTypeLabel[l.type]} · ${l.status}`}
                                    className={cn(
                                      'block w-full truncate rounded-[3px] px-1.5 py-[3px] text-left text-[7px] hover:ring-1 hover:ring-[#2868e8]',
                                      chipCls[l.status],
                                    )}
                                  >
                                    {l.employeeName.split(' ')[0]}
                                  </button>
                                ))}
                                {leaves.length > MAX_CHIPS && (
                                  <span className="block text-[7px] text-[#71809a]">+{leaves.length - MAX_CHIPS} more</span>
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </section>

            {/* Pending requests */}
            <section className="rounded-xl border border-[#e8edf4] bg-white p-5 shadow-[0_3px_12px_rgba(33,59,95,.04)]" aria-labelledby="pending-heading">
              <h2 id="pending-heading" className="text-[12px] text-[#19315b]">Pending requests</h2>
              {pending.length === 0 ? (
                <p className="mt-4 text-[11px] text-[#71809a]">
                  {loadState === 'loading' ? 'Loading…' : 'No pending requests.'}
                </p>
              ) : (
                <ul className="mt-4 space-y-3">
                  {pending.map((r) => (
                    <li key={r.uid} className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <Link
                          href={`/people/${encodeURIComponent(r.employeeId)}`}
                          className="block truncate text-[12px] font-bold text-[#102a55] hover:text-[#2868e8] hover:underline"
                        >
                          {r.employeeName}
                        </Link>
                        <button
                          type="button"
                          onClick={() => setSelectedUid(r.uid)}
                          className="mt-0.5 text-left text-[9px] text-[#71809a] hover:text-[#2868e8] hover:underline"
                        >
                          {formatShortRange(r.from, r.to)} · {formatDays(r.days)}
                        </button>
                      </div>
                      {canManage && (
                        <div className="flex shrink-0 gap-1">
                          <button
                            type="button"
                            disabled={busyUid === r.uid}
                            onClick={() => decide(r, 'Rejected')}
                            className="h-6 rounded-[4px] border border-[#f3c9ce] px-2 text-[8px] font-medium text-[#ea5263] hover:bg-[#fff0f1] disabled:opacity-50"
                          >
                            Reject
                          </button>
                          <button
                            type="button"
                            disabled={busyUid === r.uid}
                            onClick={() => decide(r, 'Approved')}
                            className="h-6 rounded-[4px] border border-[#cfd9ea] px-2 text-[8px] font-medium text-[#2868e8] hover:bg-[#edf4ff] disabled:opacity-50"
                          >
                            Approve
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}

        <section className="mt-4 rounded-xl border border-[#e8edf4] bg-white p-5 shadow-[0_3px_12px_rgba(33,59,95,.04)]" aria-labelledby="holidays-heading">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="holidays-heading" className="text-[12px] font-medium text-[#19315b]">Holidays</h2>
              <p className="mt-1 text-[10px] text-[#71809a]">Organization holidays reduce weekly employee availability.</p>
            </div>
            {canManageHolidays && !holidayForm && (
              <button
                type="button"
                onClick={() => setHolidayForm({ id: null, name: '', date: '', hoursPerDay: '8' })}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2868e8] px-3 text-[10px] font-medium text-white hover:bg-[#225fe2]"
              >
                <Plus className="size-3" />
                Add holiday
              </button>
            )}
          </div>

          {canManageHolidays && holidayForm && (
            <div className="mt-4 grid gap-3 rounded-lg border border-[#e8edf4] bg-[#f7f9fc] p-3 sm:grid-cols-4">
              <label className="text-[9px] font-semibold text-[#3b4f70]">
                Name
                <input
                  value={holidayForm.name}
                  maxLength={120}
                  onChange={(event) => setHolidayForm({ ...holidayForm, name: event.target.value })}
                  className={cn(selectCls, 'mt-1 w-full')}
                />
              </label>
              <label className="text-[9px] font-semibold text-[#3b4f70]">
                Date
                <input
                  type="date"
                  value={holidayForm.date}
                  onChange={(event) => setHolidayForm({ ...holidayForm, date: event.target.value })}
                  className={cn(selectCls, 'mt-1 w-full')}
                />
              </label>
              <label className="text-[9px] font-semibold text-[#3b4f70]">
                Hours per day
                <input
                  type="number"
                  min="0.25"
                  max="24"
                  step="0.25"
                  value={holidayForm.hoursPerDay}
                  onChange={(event) => setHolidayForm({ ...holidayForm, hoursPerDay: event.target.value })}
                  className={cn(selectCls, 'mt-1 w-full')}
                />
              </label>
              <div className="flex items-end gap-2">
                <button type="button" disabled={holidayBusy} onClick={() => void saveHolidayChanges()} className={primaryBtn}>
                  {holidayBusy ? 'Saving…' : 'Save'}
                </button>
                <button type="button" disabled={holidayBusy} onClick={() => setHolidayForm(null)} className={secondaryBtn}>
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[420px] text-left">
              <thead className="bg-[#f7f9fc]">
                <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
                  <th className="px-3 py-2">Holiday</th>
                  <th className="px-3 py-2">Date</th>
                  <th className="px-3 py-2">Hours</th>
                  {canManageHolidays && <th className="px-3 py-2 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {holidays.map((holiday) => (
                  <tr key={holiday.id} className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70]">
                    <td className="px-3 py-2.5 font-medium text-[#102a55]">{holiday.name}</td>
                    <td className="px-3 py-2.5">{formatDate(holiday.date)}</td>
                    <td className="px-3 py-2.5">{holiday.hoursPerDay}h</td>
                    {canManageHolidays && (
                      <td className="px-3 py-2.5">
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            disabled={holidayBusy}
                            onClick={() => setHolidayForm({
                              id: holiday.id,
                              name: holiday.name,
                              date: holiday.date,
                              hoursPerDay: String(holiday.hoursPerDay),
                            })}
                            className="text-[9px] font-medium text-[#2868e8] hover:underline disabled:opacity-50"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            disabled={holidayBusy}
                            onClick={() => void removeHoliday(holiday)}
                            className="text-[9px] font-medium text-[#ea5263] hover:underline disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {holidays.length === 0 && (
                  <tr>
                    <td colSpan={canManageHolidays ? 4 : 3} className="px-3 py-6 text-center text-[10px] text-[#71809a]">
                      No holidays have been added to this organization.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        {/* All requests (filterable list) */}
        {loadState !== 'error' && (
          <section className="mt-4 rounded-xl border border-[#e8edf4] bg-white p-0 shadow-[0_3px_12px_rgba(33,59,95,.04)]" aria-labelledby="requests-heading">
            <div className="flex items-center justify-between p-5 pb-3">
              <h2 id="requests-heading" className="text-[12px] text-[#19315b]">All leave requests</h2>
              <span className="text-[10px] text-[#71809a]">{tableRows.length} {tableRows.length === 1 ? 'request' : 'requests'}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left">
                <thead className="bg-[#f7f9fc]">
                  <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
                    <th className="px-5 py-2.5">Employee</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5">Dates</th>
                    <th className="px-4 py-2.5">Days</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-5 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(showAll ? tableRows : tableRows.slice(0, TABLE_PREVIEW)).map((r) => (
                    <tr key={r.uid} className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70]">
                      <td className="px-5 py-3">
                        <Link
                          href={`/people/${encodeURIComponent(r.employeeId)}`}
                          className="font-semibold text-[#102a55] hover:text-[#2868e8] hover:underline"
                        >
                          {r.employeeName}
                        </Link>
                        <span className="block text-[9px] text-[#8290a5]">{r.role}</span>
                      </td>
                      <td className="px-4 py-3">{leaveTypeLabel[r.type]}</td>
                      <td className="px-4 py-3">
                        {r.from === r.to ? formatDate(r.from) : `${formatDate(r.from)} – ${formatDate(r.to)}`}
                      </td>
                      <td className="px-4 py-3">{formatDays(r.days)}</td>
                      <td className="px-4 py-3">
                        <span className={cn('rounded-full px-2 py-1 text-[8px] font-semibold', statusPillCls[r.status])}>{r.status}</span>
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedUid(r.uid)}
                            className="h-6 rounded-[4px] border border-[#e6ebf2] px-2 text-[8px] font-medium text-[#102a55] hover:bg-[#f5f7fb]"
                          >
                            View
                          </button>
                          {canManage && r.status === 'Pending' && (
                            <>
                              <button
                                type="button"
                                disabled={busyUid === r.uid}
                                onClick={() => decide(r, 'Rejected')}
                                className="h-6 rounded-[4px] border border-[#f3c9ce] px-2 text-[8px] font-medium text-[#ea5263] hover:bg-[#fff0f1] disabled:opacity-50"
                              >
                                Reject
                              </button>
                              <button
                                type="button"
                                disabled={busyUid === r.uid}
                                onClick={() => decide(r, 'Approved')}
                                className="h-6 rounded-[4px] border border-[#cfd9ea] px-2 text-[8px] font-medium text-[#2868e8] hover:bg-[#edf4ff] disabled:opacity-50"
                              >
                                Approve
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {tableRows.length === 0 && (
                <p className="border-t border-[#e8edf4] px-5 py-8 text-center text-[10px] text-[#71809a]">
                  {loadState === 'loading' ? 'Loading leave requests…' : 'No leave requests match your filters.'}
                </p>
              )}
            </div>
            {tableRows.length > TABLE_PREVIEW && (
              <div className="border-t border-[#e8edf4] px-5 py-3 text-center">
                <button
                  type="button"
                  onClick={() => setShowAll((v) => !v)}
                  className="text-[10px] font-medium text-[#2868e8] hover:underline"
                >
                  {showAll ? 'Show fewer' : `Show all ${tableRows.length}`}
                </button>
              </div>
            )}
          </section>
        )}
      </div>

      {adding && !!user && requiresEmployeeProfile(user.role) && canRequestLeave && (
        <AddLeaveModal
          employeeName={user.name}
          existing={requests}
          onClose={() => setAdding(false)}
          onCreated={savedLeave}
        />
      )}
      {selected && (
        <LeaveDetailModal
          request={selected}
          busy={busyUid === selected.uid}
          canManage={canManage}
          canWithdraw={canWithdraw}
          onClose={() => {
            setSelectedUid(null)
            if (requestParam) router.replace('/leave', { scroll: false })
          }}
          onWithdraw={() => void withdrawLeave(selected)}
          onApprove={async () => {
            if (await decide(selected, 'Approved')) setSelectedUid(null)
          }}
          onReject={async () => {
            if (await decide(selected, 'Rejected')) setSelectedUid(null)
          }}
        />
      )}
      <Toast message={toast} onClose={closeToast} />
    </AppShell>
  )
}

export default function LeavePage() {
  // useSearchParams requires a Suspense boundary for production builds.
  return (
    <Suspense fallback={<AppShell active="Leave and Holidays"><div className="px-7 py-7 text-[11px] text-[#71809a]">Loading…</div></AppShell>}>
      <LeaveScreen />
    </Suspense>
  )
}
