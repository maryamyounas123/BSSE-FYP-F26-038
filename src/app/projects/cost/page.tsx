'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import { ProjectHeader, StatusBadge, type Status } from '@/components/project-tabs'
import { Modal, Toast, cardCls, inputCls, labelCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { cn } from '@/lib/utils'

type Project = { id: number; name: string; budget: string | number | null }
type Week = {
  project_id: number
  project_name: string
  budget: string | number | null
  week_start: string
  planned_hours: string | number
  actual_hours: string | number
}
type ChangeRequest = {
  id: string
  project_id: number
  project_name: string
  title: string
  requested_amount: string | number
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  created_at: string
}

function money(value: number | null) {
  if (value === null) return 'Not set'
  return new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(value)
}

export default function CostPage() {
  const { can } = useWorkspacePermissions()
  const [projects, setProjects] = useState<Project[]>([])
  const [weeks, setWeeks] = useState<Week[]>([])
  const [requests, setRequests] = useState<ChangeRequest[]>([])
  const [projectId, setProjectId] = useState('')
  const [rangeWeeks, setRangeWeeks] = useState<12 | 24>(12)
  const [loadingPlan, setLoadingPlan] = useState(true)
  const [projectedFinalCost, setProjectedFinalCost] = useState<number | null>(null)
  const [selected, setSelected] = useState<ChangeRequest | null>(null)
  const [open, setOpen] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ title: '', amount: '', reason: '' })

  const loadRequests = useCallback(async () => {
    const response = await fetch('/api/budget-change-requests')
    const body = await response.json()
    if (!response.ok || !body.success) throw new Error(body.message || 'Could not load budget change requests.')
    setRequests(body.requests as ChangeRequest[])
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([
      fetch('/api/projects').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load projects.')
        return body.projects as Project[]
      }),
      fetch(`/api/plan-actual?weeks=${rangeWeeks}`).then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load project hours.')
        return body.weeks as Week[]
      }),
      fetch('/api/budget-change-requests').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load budget change requests.')
        return body.requests as ChangeRequest[]
      }),
    ])
      .then(([loadedProjects, loadedWeeks, loadedRequests]) => {
        if (!active) return
        setProjects(loadedProjects)
        setWeeks(loadedWeeks)
        setRequests(loadedRequests)
        setProjectId((current) => current || String(loadedProjects[0]?.id ?? ''))
        setError(null)
      })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load plan vs actual.') })
      .finally(() => { if (active) setLoadingPlan(false) })
    return () => { active = false }
  }, [rangeWeeks])

  useEffect(() => {
    if (!projectId) return
    let active = true
    fetch(`/api/projects/${encodeURIComponent(projectId)}/predict-risk`)
      .then((res) => res.json())
      .then((body) => {
        if (active && body.success && body.prediction?.projected_final_cost != null) {
          setProjectedFinalCost(Number(body.prediction.projected_final_cost))
        }
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [projectId])

  const project = projects.find((item) => String(item.id) === projectId) ?? null
  const projectWeeks = useMemo(() => weeks.filter((week) => String(week.project_id) === projectId), [weeks, projectId])
  const planned = projectWeeks.reduce((total, week) => total + Number(week.planned_hours), 0)
  const actual = projectWeeks.reduce((total, week) => total + Number(week.actual_hours), 0)
  const projectRequests = requests.filter((request) => String(request.project_id) === projectId)

  const submit = async () => {
    if (!project || !form.title.trim() || Number(form.amount) <= 0) return
    setError(null)
    setSaving(true)
    try {
      const response = await fetch('/api/budget-change-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: project.id,
          title: form.title,
          requested_amount: Number(form.amount),
          reason: form.reason,
        }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not submit budget change request.')
      await loadRequests()
      setForm({ title: '', amount: '', reason: '' })
      setOpen(false)
      setToast('Budget change request submitted.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not submit request.')
    } finally {
      setSaving(false)
    }
  }

  const decide = async (item: ChangeRequest, status: 'approved' | 'rejected') => {
    setError(null)
    try {
      const response = await fetch(`/api/budget-change-requests/${item.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not decide request.')
      await loadRequests()
      setSelected(null)
      setToast(status === 'approved' ? 'Budget approved and added to the project baseline.' : 'Budget change request rejected.')
    } catch (decisionError) {
      setError(decisionError instanceof Error ? decisionError.message : 'Could not decide request.')
    }
  }

  const statuses: Record<ChangeRequest['status'], { label: string; tone: Status }> = {
    pending: { label: 'Pending', tone: 'watch' },
    approved: { label: 'Approved', tone: 'healthy' },
    rejected: { label: 'Rejected', tone: 'risk' },
  }

  return (
    <AppShell active="Projects">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <ProjectHeader
          title="Plan vs actual & cost forecast"
          subtitle="Compare planned allocations against approved weekly hours, approved budget baseline, and ML-projected final cost."
          activeTab="Cost"
          projectName={project?.name ?? 'Projects'}
          projectHref={project ? `/projects/overview?project_id=${project.id}` : '/projects'}
          action={can('budget.manage') ? <button className={primaryBtn} onClick={() => setOpen(true)} disabled={!project}>Request budget change</button> : undefined}
        />
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}
        <div className="mt-4 flex flex-wrap items-end gap-3">
          <label className="block min-w-[260px] flex-1 text-[9px] font-semibold text-[#102a55]">Project
            <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className={cn(inputCls, 'mt-1')}>
              {projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label className="block min-w-[150px] text-[9px] font-semibold text-[#102a55]">History range
            <select value={rangeWeeks} onChange={(event) => { setLoadingPlan(true); setRangeWeeks(Number(event.target.value) as 12 | 24) }} className={cn(inputCls, 'mt-1')}>
              <option value={12}>Last 12 weeks</option>
              <option value={24}>Last 24 weeks</option>
            </select>
          </label>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          {[
            { title: 'Approved budget', value: money(project?.budget === null || project?.budget === undefined ? null : Number(project.budget)), sub: 'Current project baseline' },
            { title: 'Projected final cost', value: money(projectedFinalCost), sub: 'ML spend & burn rate forecast' },
            { title: 'Planned hours', value: `${planned.toLocaleString()}h`, sub: `Allocations across ${rangeWeeks} weeks` },
            { title: 'Approved actual hours', value: `${actual.toLocaleString()}h`, sub: 'Approved weekly hours only' },
          ].map((item) => <div key={item.title} className={cardCls}><p className="text-[10px] font-medium text-[#3b4f70]">{item.title}</p><p className="mt-2 text-[20px] font-semibold tracking-[-.03em] text-[#102a55]">{item.value}</p><p className="mt-1 text-[9px] text-[#71809a]">{item.sub}</p></div>)}
        </div>

        <section className={cn(cardCls, 'mt-3')}>
          <div className="flex items-center justify-between gap-3"><h2 className="text-[12px] font-medium text-[#102a55]">Planned vs actual hours</h2><span className="text-[9px] text-[#71809a]">Last {rangeWeeks} weeks · approved actuals only</span></div>
          {loadingPlan ? <p className="py-10 text-center text-[10px] text-[#71809a]">Loading plan vs actual…</p> : projectWeeks.length === 0 ? <p className="py-10 text-center text-[10px] text-[#71809a]">No project hours are available for this period.</p> : <div className="mt-4 h-[240px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={projectWeeks} barGap={4}>
                <CartesianGrid vertical={false} stroke="#eef1f6" />
                <XAxis dataKey="week_start" tickFormatter={(value: string) => new Date(`${value}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} tickLine={false} axisLine={{ stroke: '#e8edf4' }} tick={{ fontSize: 9, fill: '#71809a' }} />
                <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 9, fill: '#71809a' }} unit="h" width={42} />
                <Tooltip cursor={{ fill: '#f5f7fb' }} formatter={(value) => `${value}h`} contentStyle={{ fontSize: 10, borderRadius: 8, border: '1px solid #e8edf4' }} />
                <Legend iconType="square" iconSize={8} wrapperStyle={{ fontSize: 9, color: '#71809a' }} />
                <Bar dataKey="planned_hours" name="Planned" fill="#cbd5e1" radius={[2, 2, 0, 0]} maxBarSize={28} />
                <Bar dataKey="actual_hours" name="Approved actual" fill="#2868e8" radius={[2, 2, 0, 0]} maxBarSize={28} />
              </BarChart>
            </ResponsiveContainer>
          </div>}
        </section>

        <section className={cn(cardCls, 'mt-3')}>
          <h2 className="text-[12px] font-medium text-[#102a55]">Budget change requests</h2>
          {projectRequests.map((item) => {
            const state = statuses[item.status]
            return (
              <button key={item.id} onClick={() => setSelected(item)} className="flex w-full items-center gap-3 border-b border-[#e8edf4] px-1 py-3 text-left hover:bg-[#f5f7fb]">
                <span className="flex-1"><span className="block text-[11px] font-semibold text-[#102a55]">{item.title}</span><span className="block text-[9px] text-[#71809a]">{new Date(item.created_at).toLocaleDateString()} · {money(Number(item.requested_amount))}</span></span>
                <StatusBadge status={state.tone}>{state.label}</StatusBadge><ChevronRight className="size-3.5 text-[#71809a]" />
              </button>
            )
          })}
          {projectRequests.length === 0 && <p className="py-6 text-center text-[10px] text-[#71809a]">No budget change requests for this project.</p>}
        </section>
      </div>

      <Modal open={open && can('budget.manage')} onClose={() => setOpen(false)} title="Request budget change" description={`${project?.name ?? 'Project'} · baseline ${money(project?.budget === null || project?.budget === undefined ? null : Number(project.budget))}`} footer={<><button className={secondaryBtn} onClick={() => setOpen(false)}>Cancel</button><button className={primaryBtn} onClick={() => void submit()} disabled={saving || !form.title.trim() || Number(form.amount) <= 0}>{saving ? 'Submitting…' : 'Submit request'}</button></>}>
        <div className="space-y-3">
          <div><label htmlFor="cr-title" className={labelCls}>Change title</label><input id="cr-title" className={inputCls} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></div>
          <div><label htmlFor="cr-amount" className={labelCls}>Amount (PKR)</label><input id="cr-amount" type="number" min="0.01" step="0.01" className={inputCls} value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></div>
          <div><label htmlFor="cr-reason" className={labelCls}>Reason</label><textarea id="cr-reason" rows={3} className={cn(inputCls, 'h-auto py-2')} value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} /></div>
        </div>
      </Modal>
      <Modal open={!!selected} onClose={() => setSelected(null)} title={selected?.title ?? ''} description={selected ? `${money(Number(selected.requested_amount))} · ${selected.status}` : undefined} footer={<><button className={secondaryBtn} onClick={() => setSelected(null)}>Close</button>{selected?.status === 'pending' && can('budget.manage') && <><button className={secondaryBtn} onClick={() => void decide(selected, 'rejected')}>Reject</button><button className={primaryBtn} onClick={() => void decide(selected, 'approved')}>Approve</button></>}</>}>
        {selected && <p className="text-[11px] leading-relaxed text-[#3b4f70]">{selected.reason || 'No reason provided.'}</p>}
      </Modal>
      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}