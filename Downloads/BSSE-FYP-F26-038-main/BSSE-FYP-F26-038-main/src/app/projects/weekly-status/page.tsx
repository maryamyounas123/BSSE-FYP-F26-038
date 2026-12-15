'use client'

import Link from 'next/link'
import Image from 'next/image'
import { useEffect, useMemo, useState } from 'react'
import { Check, Download } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { ProjectHeader } from '@/components/project-tabs'
import { Toast, primaryBtn, secondaryBtn } from '@/components/modal'
import { downloadFile, toCsv } from '@/lib/download'
import { fetchCapacityAlerts, type CapacityAlert } from '@/lib/capacity-alerts'
import { cn } from '@/lib/utils'

type Dashboard = {
  tenantName: string
  tenantLogoUrl: string | null
  week_start: string
  projects: Array<{ id: number; name: string; status: string; end_date: string | null; allocated_hours: number | string }>
  summary: {
    project_count: number
    active_projects: number
    planning_projects: number
    on_hold_projects: number
    completed_projects: number
    people_count: number
    weekly_capacity: number
    available_capacity: number
    allocated_hours: number
    utilization: number
    overloaded_people: number
  }
}
type RequestItem = { id: string; title: string; status: string; priority_score: number }
type TimeEntry = { week_start: string; hours: number | string; status: string }
type BudgetChange = { id: string; title: string; project_name: string; status: string; requested_amount: number | string }

function dateLabel(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
}

export default function WeeklyStatusPage() {
  const [dashboard, setDashboard] = useState<Dashboard | null>(null)
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [entries, setEntries] = useState<TimeEntry[]>([])
  const [budgetChanges, setBudgetChanges] = useState<BudgetChange[]>([])
  const [alerts, setAlerts] = useState<CapacityAlert[]>([])
  const [toast, setToast] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    Promise.all([
      fetch('/api/dashboard').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load dashboard data.')
        return body as Dashboard
      }),
      fetch('/api/requests').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load requests.')
        return body.requests as RequestItem[]
      }),
      fetch('/api/time-entries').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load weekly hours.')
        return body.entries as TimeEntry[]
      }),
      fetch('/api/budget-change-requests').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load budget requests.')
        return body.requests as BudgetChange[]
      }),
      fetchCapacityAlerts(),
    ])
      .then(([loadedDashboard, loadedRequests, loadedEntries, loadedChanges, loadedAlerts]) => {
        if (!active) return
        setDashboard(loadedDashboard)
        setRequests(loadedRequests)
        setEntries(loadedEntries)
        setBudgetChanges(loadedChanges)
        setAlerts(loadedAlerts.alerts)
      })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load weekly report.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const summary = dashboard?.summary
  const weekStart = dashboard?.week_start ?? ''
  const approvedActualHours = entries
    .filter((entry) => entry.status === 'approved' && entry.week_start === weekStart)
    .reduce((total, entry) => total + Number(entry.hours), 0)
  const pendingDecisions = [
    ...requests.filter((request) => ['business_review', 'portfolio_review'].includes(request.status)).map((request) => ({ title: request.title, meta: `Demand · Priority ${request.priority_score}`, href: `/requests/${request.id}` })),
    ...budgetChanges.filter((request) => request.status === 'pending').map((request) => ({ title: request.title, meta: `${request.project_name} · PKR ${Number(request.requested_amount).toLocaleString()}`, href: '/projects/cost' })),
  ]
  const health = [
    { value: summary?.project_count ?? 0, label: 'projects in portfolio', href: '/projects' },
    { value: summary?.active_projects ?? 0, label: 'active', href: '/projects?status=active' },
    { value: summary?.planning_projects ?? 0, label: 'planning', href: '/projects?status=planning' },
    { value: summary?.on_hold_projects ?? 0, label: 'on hold', href: '/projects?status=on-hold' },
  ]
  const capacity = [
    { label: 'Team utilization', value: `${summary?.utilization ?? 0}%`, href: '/planner' },
    { label: 'People over capacity', value: String(summary?.overloaded_people ?? 0), href: '/capacity/alerts' },
    { label: 'Approved actual hours', value: `${approvedActualHours}h`, href: '/time-entries' },
  ]
  const topRisks = useMemo(() => alerts.filter((alert) => alert.kind === 'Overloaded').slice(0, 5), [alerts])

  const exportCsv = () => {
    if (!dashboard) return
    const rows: (string | number)[][] = [
      ['Weekly portfolio report', `Week of ${weekStart}`],
      [],
      ['Metric', 'Value'],
      ...health.map((item) => [item.label, item.value]),
      ...capacity.map((item) => [item.label, item.value]),
      [],
      ['Capacity alert', 'Employee', 'Week', 'Utilization', 'Overload hours'],
      ...topRisks.map((alert) => [alert.severity, alert.employeeName, alert.weekStart, alert.utilization ?? 'N/A', alert.overloadHours]),
      [],
      ['Project', 'Status', 'Allocated hours'],
      ...dashboard.projects.map((project) => [project.name, project.status, Number(project.allocated_hours)]),
    ]
    downloadFile(`weekly-portfolio-report-${weekStart || 'current'}.csv`, toCsv(rows))
    setToast('Weekly portfolio CSV downloaded.')
  }

  return (
    <AppShell active="Projects">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="print:hidden">
          <ProjectHeader title="Weekly portfolio report" subtitle={`Live tenant status for the week of ${weekStart ? dateLabel(weekStart) : 'current week'}.`} activeTab="Weekly status" action={<button className={primaryBtn} onClick={() => window.print()}><Download className="size-3.5" /> Print / PDF</button>} />
          <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-1.5 text-[9px] text-[#11a875]"><Check className="size-3" />{loading ? 'Refreshing sources…' : 'Live database sources refreshed'}</p>
            <div className="flex gap-2"><button className={secondaryBtn} onClick={exportCsv} disabled={!dashboard}><Download className="size-3.5" /> Export CSV</button><Link href="/reports" className={secondaryBtn}>Reports &amp; exports</Link></div>
          </div>
        </div>
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}

        <article className="mt-4 rounded-xl border border-[#e8edf4] bg-white p-5 shadow-[0_3px_12px_rgba(33,59,95,.04)] md:p-9">
          <div className="flex items-center justify-between border-b-2 border-[#102a55] pb-4"><span className="flex items-center gap-2">{dashboard?.tenantLogoUrl ? <Image src={dashboard.tenantLogoUrl} alt="" width={28} height={28} unoptimized className="size-7 rounded-md object-contain" /> : <span className="grid size-7 place-items-center rounded-md bg-[#2868e8] text-[12px] font-bold text-white">{(dashboard?.tenantName ?? 'W').slice(0, 1).toUpperCase()}</span>}<span className="text-[13px] font-semibold text-[#102a55]">{dashboard?.tenantName ?? 'Workspace'}</span></span><span className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">{weekStart ? `Week of ${dateLabel(weekStart)}` : 'Live weekly report'}</span></div>
          <h2 className="mt-5 text-[11px] font-medium text-[#102a55]">Portfolio status</h2>
          <div className="mt-3 grid grid-cols-2 gap-y-4 border-b border-[#e8edf4] pb-5 md:grid-cols-4">
            {health.map((item, index) => <Link key={item.label} href={item.href} className={cn('group px-0 md:px-4', index > 0 && 'md:border-l md:border-[#e8edf4]', index === 0 && 'md:pl-0')}><p className="text-[20px] font-semibold text-[#102a55] group-hover:text-[#2868e8]">{item.value}</p><p className="mt-0.5 text-[9px] text-[#71809a]">{item.label}</p></Link>)}
          </div>
          <div className="grid gap-6 border-b border-[#e8edf4] py-5 md:grid-cols-2 md:gap-10">
            <section><h2 className="text-[11px] font-medium text-[#102a55]">Capacity risks</h2><ul className="mt-3 space-y-2">{topRisks.map((alert) => <li key={alert.fingerprint}><Link href={`/capacity/alerts?employee_id=${alert.employeeId}`} className="flex items-start gap-3 rounded-md p-1.5 hover:bg-[#f5f7fb]"><span className="grid size-9 shrink-0 place-items-center rounded-full bg-[#fff0f1] text-[7px] font-bold text-[#ea5263]">{alert.severity}</span><span><span className="block text-[11px] font-semibold text-[#102a55]">{alert.employeeName}</span><span className="block text-[9px] text-[#3b4f70]">{alert.overloadHours}h over available capacity · {alert.weekStart}</span></span></Link></li>)}</ul>{topRisks.length === 0 && <p className="mt-3 text-[9px] text-[#71809a]">No overloaded team members detected in the current forecast window.</p>}</section>
            <section className="md:border-l md:border-[#e8edf4] md:pl-10"><h2 className="text-[11px] font-medium text-[#102a55]">Capacity &amp; actuals</h2><ul className="mt-2 divide-y divide-[#e8edf4]">{capacity.map((item) => <li key={item.label}><Link href={item.href} className="flex justify-between py-2.5 text-[10px] text-[#3b4f70] hover:text-[#2868e8]">{item.label}<span className="font-semibold text-[#102a55]">{item.value}</span></Link></li>)}</ul><p className="mt-3 text-[8px] text-[#8290a5]">{summary?.allocated_hours ?? 0}h allocated across {summary?.people_count ?? 0} people; capacity {summary?.available_capacity ?? 0}h after leave and holidays.</p></section>
          </div>
          <div className="grid gap-6 pt-5 md:grid-cols-2 md:gap-10">
            <section><h2 className="text-[11px] font-medium text-[#102a55]">Decisions needed</h2><ul className="mt-2 divide-y divide-[#e8edf4]">{pendingDecisions.slice(0, 8).map((item) => <li key={`${item.href}-${item.title}`}><Link href={item.href} className="flex flex-wrap items-center justify-between gap-2 py-2.5 hover:text-[#2868e8]"><span className="text-[10px] font-semibold text-[#102a55]">{item.title}</span><span className="text-[8px] text-[#71809a]">{item.meta}</span></Link></li>)}</ul>{pendingDecisions.length === 0 && <p className="py-3 text-[9px] text-[#71809a]">No pending demand or budget decisions.</p>}</section>
            <section className="md:border-l md:border-[#e8edf4] md:pl-10"><h2 className="text-[11px] font-medium text-[#102a55]">Projects in focus</h2><ul className="mt-2 divide-y divide-[#e8edf4]">{dashboard?.projects.map((project) => <li key={project.id}><Link href="/projects" className="flex items-center justify-between gap-3 py-2.5 hover:text-[#2868e8]"><span><span className="block text-[10px] font-semibold text-[#102a55]">{project.name}</span><span className="block text-[8px] text-[#71809a]">{project.end_date ? `Ends ${dateLabel(project.end_date)}` : 'No end date set'}</span></span><span className="text-[9px] text-[#3b4f70]">{project.allocated_hours}h</span></Link></li>)}</ul></section>
          </div>
        </article>
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}
