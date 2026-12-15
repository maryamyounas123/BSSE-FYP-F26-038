'use client'

import Link from 'next/link'
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, ArrowLeft, ChevronRight, Search, X } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import { Toast, cardCls, inputCls, primaryBtn, secondaryBtn } from '@/components/modal'
import {
  OVERLOAD_ABOVE_PCT,
  fetchCapacityAlerts,
  type AlertSeverity,
  type CapacityAlert,
  type EmployeeLookup,
  type OverloadRule,
} from '@/lib/capacity-alerts'
import { cn } from '@/lib/utils'

type Filter = 'All' | AlertSeverity | 'Resolved'
const filters: Filter[] = ['All', 'Critical', 'High', 'Medium', 'Resolved']
const filterLabel: Record<Filter, string> = {
  All: 'All alerts',
  Critical: 'Critical',
  High: 'High',
  Medium: 'Medium',
  Resolved: 'Resolved',
}

const severityCls: Record<AlertSeverity, string> = {
  Critical: 'bg-[#fff0f1] text-[#ea5263]',
  High: 'bg-[#ffe9d6] text-[#c2570c]',
  Medium: 'bg-[#fff7e8] text-[#d38a12]',
}

function pctTone(pct: number | null, rule: OverloadRule) {
  if (pct === null || pct > OVERLOAD_ABOVE_PCT || pct >= rule.critical_threshold) return 'text-[#ea5263]'
  if (pct >= rule.warning_threshold) return 'text-[#d38a12]'
  return 'text-[#0f9a6b]'
}

function weekLabel(iso: string) {
  return new Date(`${iso}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })
}

/** Employee Profile routes use the database employee ID. */
function profileHref(alert: Pick<CapacityAlert, 'employeeId' | 'employeeName'>) {
  return `/people/${encodeURIComponent(alert.employeeId)}`
}

function AlertsScreen() {
  const { can } = useWorkspacePermissions()
  const router = useRouter()
  const searchParams = useSearchParams()
  const employeeParam = Number(searchParams.get('employee_id'))
  const employeeId = Number.isInteger(employeeParam) && employeeParam > 0 ? employeeParam : null

  const [alerts, setAlerts] = useState<CapacityAlert[]>([])
  const [people, setPeople] = useState<EmployeeLookup[]>([])
  const [resolved, setResolved] = useState<string[]>([])
  const [rule, setRule] = useState<OverloadRule>({
    warning_threshold: 90,
    critical_threshold: 120,
    consecutive_weeks: 1,
    enabled: true,
  })
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [errorText, setErrorText] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [savingFingerprint, setSavingFingerprint] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>('All')
  const [query, setQuery] = useState('')
  const [toast, setToast] = useState<string | null>(null)
  const closeToast = useCallback(() => setToast(null), [])

  useEffect(() => {
    let cancelled = false
    Promise.resolve()
      .then(() => {
        if (!cancelled) setState('loading')
        return fetchCapacityAlerts()
      })
      .then((data) => {
        if (cancelled) return
        setAlerts(data.alerts)
        setPeople(data.employees)
        setResolved(data.resolved)
        setRule(data.rule)
        setState('ready')
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setErrorText(err instanceof Error ? err.message : 'Something went wrong')
        setState('error')
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])

  const isResolved = useCallback((a: CapacityAlert) => resolved.includes(a.fingerprint), [resolved])

  async function toggleResolved(a: CapacityAlert) {
    const nextResolved = !isResolved(a)
    setSavingFingerprint(a.fingerprint)
    try {
      const response = await fetch('/api/capacity/alerts', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          employee_id: a.employeeId,
          week_start: a.weekStart,
          fingerprint: a.fingerprint,
          resolved: nextResolved,
        }),
      })
      const data = await response.json()
      if (!response.ok || !data.success) {
        throw new Error(data.message || 'Could not update alert status')
      }

      setResolved((current) =>
        nextResolved
          ? [...current.filter((fingerprint) => fingerprint !== a.fingerprint), a.fingerprint]
          : current.filter((fingerprint) => fingerprint !== a.fingerprint),
      )
      setToast(nextResolved ? `Alert marked resolved for ${a.employeeName}` : 'Alert reopened')
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not update alert status')
    } finally {
      setSavingFingerprint(null)
    }
  }

  const scoped = useMemo(() => {
    const q = query.trim().toLowerCase()
    return alerts.filter(
      (a) =>
        (employeeId === null || a.employeeId === employeeId) &&
        (!q ||
          a.employeeName.toLowerCase().includes(q) ||
          a.role.toLowerCase().includes(q) ||
          a.department.toLowerCase().includes(q) ||
          a.projects.some((p) => p.name.toLowerCase().includes(q))),
    )
  }, [alerts, employeeId, query])

  const active = scoped.filter((a) => !isResolved(a))
  const resolvedList = scoped.filter(isResolved)

  const kpi = useMemo(() => {
    const overloaded = new Set(active.filter((a) => a.kind === 'Overloaded').map((a) => a.employeeId))
    const atRisk = new Set(active.filter((a) => a.kind === 'At risk').map((a) => a.employeeId))
    overloaded.forEach((id) => atRisk.delete(id))
    return {
      total: active.length,
      overloaded: overloaded.size,
      atRisk: atRisk.size,
      critical: active.filter((a) => a.severity === 'Critical').length,
    }
  }, [active])

  const counts: Record<Filter, number> = {
    All: active.length,
    Critical: active.filter((a) => a.severity === 'Critical').length,
    High: active.filter((a) => a.severity === 'High').length,
    Medium: active.filter((a) => a.severity === 'Medium').length,
    Resolved: resolvedList.length,
  }

  const rows = filter === 'Resolved' ? resolvedList : filter === 'All' ? active : active.filter((a) => a.severity === filter)
  const focusedPerson = employeeId === null ? null : people.find((p) => p.id === employeeId)

  function goBack() {
    if (window.history.length > 1) router.back()
    else router.push('/planner')
  }

  const cards = [
    { label: 'Total active alerts', value: kpi.total, hint: 'Next 12 weeks', tone: 'text-[#102a55]' },
    { label: 'Overloaded employees', value: kpi.overloaded, hint: `Over ${OVERLOAD_ABOVE_PCT}% of effective capacity`, tone: 'text-[#ea5263]' },
    { label: 'Employees at risk', value: kpi.atRisk, hint: `${rule.warning_threshold}% to ${OVERLOAD_ABOVE_PCT}% of effective capacity`, tone: 'text-[#d38a12]' },
    { label: 'Critical alerts', value: kpi.critical, hint: `${rule.critical_threshold}%+ or no effective capacity`, tone: 'text-[#ea5263]' },
  ]

  return (
    <AppShell active="Capacity Alerts">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button type="button" onClick={goBack} className={secondaryBtn}>
            <ArrowLeft className="size-3.5" />
            Back
          </button>
          <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[10px] text-[#71809a]">
            <Link href="/planner" className="hover:text-[#2868e8] hover:underline">Capacity</Link>
            <ChevronRight className="size-3" />
            <span className="text-[#3b4f70]">Capacity alerts</span>
          </nav>
        </div>

        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">Capacity alerts</h1>
            <p className="mt-1 text-[11px] text-[#71809a]">
              People who are overloaded or close to their available weekly capacity over the next 12 weeks.
            </p>
          </div>
          <Link href="/planner" className={primaryBtn}>Open planner</Link>
        </div>

        <section className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Alert summary">
          {cards.map((c) => (
            <div key={c.label} className={cardCls}>
              <p className="text-[9px] font-bold uppercase tracking-[.08em] text-[#71809a]">{c.label}</p>
              <p className={cn('mt-2 text-[22px] font-medium tracking-[-.03em]', c.tone)}>
                {state === 'ready' ? c.value : '–'}
              </p>
              <p className="mt-0.5 text-[10px] text-[#71809a]">{c.hint}</p>
            </div>
          ))}
        </section>

        <section className={cn(cardCls, 'mt-4 p-0')} aria-labelledby="alerts-heading">
          <div className="flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
            <h2 id="alerts-heading" className="sr-only">Alerts</h2>
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter alerts">
              {filters.map((f) => (
                <button
                  key={f}
                  type="button"
                  role="tab"
                  aria-selected={filter === f}
                  onClick={() => setFilter(f)}
                  className={cn(
                    'h-8 rounded-md px-3 text-[11px] font-medium transition-colors',
                    filter === f ? 'bg-[#edf4ff] text-[#2868e8]' : 'text-[#3b4f70] hover:bg-[#f5f7fb]',
                  )}
                >
                  {filterLabel[f]} <span className="ml-1 text-[9px] opacity-70">{counts[f]}</span>
                </button>
              ))}
            </div>
            <label className="relative w-full lg:w-[240px]">
              <span className="sr-only">Search employees</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#8290a5]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search employees"
                className={cn(inputCls, 'pl-8')}
              />
            </label>
          </div>

          {employeeId !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#e8edf4] bg-[#f7f9fc] px-4 py-2.5 text-[10px] text-[#3b4f70]">
              <span>
                Showing alerts for <strong className="text-[#102a55]">{focusedPerson?.name ?? `employee ${employeeId}`}</strong>
              </span>
              <Link href="/capacity/alerts" className="inline-flex items-center gap-1 font-medium text-[#2868e8] hover:underline">
                <X className="size-3" />
                Show all employees
              </Link>
            </div>
          )}

          {state === 'loading' ? (
            <p className="border-t border-[#e8edf4] px-4 py-12 text-center text-sm text-[#71809a]">Loading capacity alerts...</p>
          ) : state === 'error' ? (
            <div className="border-t border-[#e8edf4] px-4 py-12 text-center">
              <p className="text-sm text-red-600">{errorText}</p>
              <button type="button" className={cn(primaryBtn, 'mt-3')} onClick={() => setReloadKey((k) => k + 1)}>
                Try again
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1040px] border-t border-[#e8edf4] text-left">
                <thead className="bg-[#f7f9fc]">
                  <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
                    <th className="px-4 py-2.5">Employee</th>
                    <th className="px-3 py-2.5">Project</th>
                    <th className="px-3 py-2.5">Week</th>
                    <th className="px-3 py-2.5">Allocated</th>
                    <th className="px-3 py-2.5">Capacity</th>
                    <th className="px-3 py-2.5">Utilisation</th>
                    <th className="px-3 py-2.5">Overload</th>
                    <th className="px-3 py-2.5">Severity</th>
                    <th className="px-3 py-2.5">Status</th>
                    <th className="px-4 py-2.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => {
                    const done = isResolved(a)
                    return (
                      <tr key={a.id} className="border-t border-[#e8edf4] align-top text-[10px] text-[#3b4f70]">
                        <td className="px-4 py-3">
                          <Link href={profileHref(a)} className="text-[11px] font-semibold text-[#102a55] hover:text-[#2868e8] hover:underline">
                            {a.employeeName}
                          </Link>
                          <span className="block text-[8px] text-[#71809a]">{a.department} · {a.role}</span>
                        </td>
                        <td className="px-3 py-3">
                          {a.projects.map((p) => (
                            <span key={p.id} className="block">
                              <span className="font-medium text-[#102a55]">{p.name}</span>
                              <span className="text-[#8290a5]"> · {p.hours}h</span>
                            </span>
                          ))}
                        </td>
                        <td className="px-3 py-3">{weekLabel(a.weekStart)}</td>
                        <td className="px-3 py-3 font-medium text-[#102a55]">{a.allocatedHours}h</td>
                        <td className="px-3 py-3">
                          <span className="font-medium text-[#102a55]">{a.availableCapacity}h</span>
                          {a.leaveHolidayHours > 0 && (
                            <span className="block text-[8px] text-[#8290a5]">of {a.weeklyCapacity}h, {a.leaveHolidayHours}h leave/holiday</span>
                          )}
                        </td>
                        <td className={cn('px-3 py-3 font-semibold', pctTone(a.utilization, rule))}>
                          {a.utilization === null ? 'No capacity' : `${a.utilization}%`}
                        </td>
                        <td className="px-3 py-3">
                          {a.overloadHours > 0 ? (
                            <span className="font-semibold text-[#ea5263]">+{a.overloadHours}h</span>
                          ) : (
                            <span className="text-[#8290a5]">None</span>
                          )}
                        </td>
                        <td className="px-3 py-3">
                          <span className={cn('rounded-full px-2 py-1 text-[8px] font-semibold', severityCls[a.severity])}>{a.severity}</span>
                        </td>
                        <td className="px-3 py-3">
                          <span
                            className={cn(
                              'rounded-full px-2 py-1 text-[8px] font-semibold',
                              done ? 'bg-[#e7f7f1] text-[#0e8a60]' : 'bg-[#edf4ff] text-[#2868e8]',
                            )}
                          >
                            {done ? 'Resolved' : 'Active'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap justify-end gap-1">
                            <Link
                              href={`/planner?employee_id=${a.employeeId}&week=${a.weekStart}`}
                              className="inline-flex h-6 items-center rounded-[4px] border border-[#cfd9ea] px-2 text-[8px] font-medium text-[#2868e8] hover:bg-[#edf4ff]"
                            >
                              Planner
                            </Link>
                            <Link
                              href={profileHref(a)}
                              className="inline-flex h-6 items-center rounded-[4px] border border-[#e6ebf2] px-2 text-[8px] font-medium text-[#102a55] hover:bg-[#f5f7fb]"
                            >
                              Profile
                            </Link>
                            {can('capacity.manage') && <button
                              type="button"
                              onClick={() => toggleResolved(a)}
                              disabled={savingFingerprint === a.fingerprint}
                              className="h-6 rounded-[4px] border border-[#e6ebf2] px-2 text-[8px] font-medium text-[#102a55] hover:bg-[#f5f7fb] disabled:cursor-wait disabled:opacity-60"
                            >
                              {savingFingerprint === a.fingerprint ? 'Saving...' : done ? 'Reopen' : 'Resolve'}
                            </button>}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>

              {rows.length === 0 && (
                <div className="flex flex-col items-center gap-2 border-t border-[#e8edf4] px-4 py-10 text-center">
                  <AlertTriangle className="size-5 text-[#a7b1c1]" />
                  <p className="text-[11px] font-medium text-[#102a55]">
                    {filter === 'Resolved'
                      ? 'No resolved alerts'
                      : alerts.length === 0
                        ? 'No capacity alerts'
                        : 'No alerts match these filters'}
                  </p>
                  <p className="text-[10px] text-[#71809a]">
                    {alerts.length === 0
                      ? 'Everyone is within 90% of their available capacity for the next 12 weeks.'
                      : employeeId !== null
                        ? 'This employee has no alerts for the selected filter.'
                        : 'Try a different filter or search.'}
                  </p>
                </div>
              )}
            </div>
          )}
        </section>

        <section className={cn(cardCls, 'mt-4')}>
          <h2 className="text-[11px] font-medium text-[#102a55]">How alerts are calculated</h2>
          <p className="mt-2 text-[10px] text-[#71809a]">
            Each alert is one person in one week. Hours come from saved project allocations; capacity is weekly capacity minus approved
            leave and holidays, the same rule the Availability Forecast and the allocation booking check use.
          </p>
          <p className="mt-2 text-[10px] text-[#71809a]">
            Alerts start at {rule.warning_threshold}% of effective capacity. Loads over {OVERLOAD_ABOVE_PCT}% are overloaded; Critical severity starts at {rule.critical_threshold}% or when hours are booked with no effective capacity. Resolutions are saved for this workspace and reopen automatically if the allocation or effective capacity changes.
          </p>
        </section>
      </div>
      <Toast message={toast} onClose={closeToast} />
    </AppShell>
  )
}

export default function CapacityAlertsPage() {
  return (
    <Suspense fallback={<AppShell active="Capacity Alerts"><div className="px-7 py-7 text-[11px] text-[#71809a]">Loading…</div></AppShell>}>
      <AlertsScreen />
    </Suspense>
  )
}
