'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'

type Project = { id: number; name: string }
type Scenario = {
  id: string
  title: string
  project_name: string
  inputs: { week_start: string; additional_weekly_hours: number; headcount_change: number }
  results: {
    current_capacity_hours: number
    projected_capacity_hours: number
    current_booked_hours: number
    projected_booked_hours: number
    current_utilization: number
    projected_utilization: number
  }
  created_at: string
}

function monday() {
  const date = new Date()
  const day = date.getUTCDay() || 7
  date.setUTCDate(date.getUTCDate() - day + 1)
  date.setUTCHours(0, 0, 0, 0)
  return date.toISOString().slice(0, 10)
}

function subscribeToWeekStart() {
  return () => {}
}

function getWeekStartSnapshot() {
  return monday()
}

function getServerWeekStartSnapshot() {
  return ''
}

export default function ScenariosPage() {
  const { can } = useWorkspacePermissions()
  const [projects, setProjects] = useState<Project[]>([])
  const [scenarios, setScenarios] = useState<Scenario[]>([])
  const [projectId, setProjectId] = useState('')
  const defaultWeekStart = useSyncExternalStore(subscribeToWeekStart, getWeekStartSnapshot, getServerWeekStartSnapshot)
  const [weekStartOverride, setWeekStartOverride] = useState<string | null>(null)
  const weekStart = weekStartOverride ?? defaultWeekStart
  const [title, setTitle] = useState('')
  const [additionalHours, setAdditionalHours] = useState('0')
  const [headcountChange, setHeadcountChange] = useState('0')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const loadScenarios = async () => {
    const response = await fetch('/api/scenarios')
    const body = await response.json()
    if (!response.ok || !body.success) throw new Error(body.message || 'Could not load scenarios.')
    setScenarios(body.scenarios as Scenario[])
  }

  useEffect(() => {
    let active = true
    Promise.all([
      fetch('/api/projects').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load projects.')
        return body.projects as Project[]
      }),
      fetch('/api/scenarios').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load scenarios.')
        return body.scenarios as Scenario[]
      }),
    ])
      .then(([loadedProjects, loadedScenarios]) => {
        if (!active) return
        setProjects(loadedProjects)
        setProjectId(String(loadedProjects[0]?.id ?? ''))
        setScenarios(loadedScenarios)
      })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load scenarios.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const saveScenario = async () => {
    setError(null)
    setSaving(true)
    try {
      const response = await fetch('/api/scenarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title,
          project_id: Number(projectId),
          week_start: weekStart,
          additional_weekly_hours: Number(additionalHours),
          headcount_change: Number(headcountChange),
        }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not calculate scenario.')
      await loadScenarios()
      setTitle('')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not calculate scenario.')
    } finally {
      setSaving(false)
    }
  }

  const removeScenario = async (id: string) => {
    setError(null)
    try {
      const response = await fetch(`/api/scenarios/${id}`, { method: 'DELETE' })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not delete scenario.')
      setScenarios((current) => current.filter((scenario) => scenario.id !== id))
    } catch (deleteError) {
      setError(deleteError instanceof Error ? deleteError.message : 'Could not delete scenario.')
    }
  }

  return (
    <AppShell active="What-if Scenarios">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">What-if scenarios</h1>
        <p className="mt-1 text-[11px] text-[#71809a]">Model project hours and headcount against effective capacity after approved leave and holidays. Each saved result is a tenant-scoped snapshot; additional headcount uses the current average for the selected week.</p>
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}
        {can('scenarios.manage') && <section className="mt-5 grid gap-3 rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)] sm:grid-cols-2 lg:grid-cols-3">
          <label className="text-[9px] font-semibold text-[#102a55]">Scenario name<input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={180} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]" /></label>
          <label className="text-[9px] font-semibold text-[#102a55]">Project<select value={projectId} onChange={(event) => setProjectId(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]">{projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}</select></label>
          <label className="text-[9px] font-semibold text-[#102a55]">Week starting<input type="date" value={weekStart} onChange={(event) => setWeekStartOverride(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]" /></label>
          <label className="text-[9px] font-semibold text-[#102a55]">Weekly hours change<input type="number" min="-168" max="168" step="0.5" value={additionalHours} onChange={(event) => setAdditionalHours(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]" /><span className="mt-1 block font-normal text-[#71809a]">Negative values reduce planned hours.</span></label>
          <label className="text-[9px] font-semibold text-[#102a55]">Headcount change<input type="number" min="-20" max="20" step="1" value={headcountChange} onChange={(event) => setHeadcountChange(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]" /><span className="mt-1 block font-normal text-[#71809a]">Each person uses tenant average weekly capacity.</span></label>
          <div className="flex items-end"><button type="button" disabled={saving || !title.trim() || !projectId} onClick={() => void saveScenario()} className="h-8 rounded-md bg-[#2868e8] px-4 text-[10px] font-semibold text-white disabled:opacity-50">{saving ? 'Calculating…' : 'Calculate & save'}</button></div>
        </section>}
        <div className="mt-5 space-y-3">
          {scenarios.map((scenario) => (
            <article key={scenario.id} className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
              <div className="flex flex-wrap items-start justify-between gap-2"><div><h2 className="text-[11px] font-semibold text-[#102a55]">{scenario.title}</h2><p className="mt-1 text-[9px] text-[#71809a]">{scenario.project_name} · Week of {scenario.inputs.week_start} · {new Date(scenario.created_at).toLocaleString()}</p></div>{can('scenarios.manage') && <button type="button" onClick={() => void removeScenario(scenario.id)} className="text-[9px] text-[#a12d3a] hover:underline">Delete</button>}</div>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Metric label="Booked hours" value={`${scenario.results.current_booked_hours} → ${scenario.results.projected_booked_hours}`} />
                <Metric label="Capacity hours" value={`${scenario.results.current_capacity_hours} → ${scenario.results.projected_capacity_hours}`} />
                <Metric label="Utilization" value={`${scenario.results.current_utilization}% → ${scenario.results.projected_utilization}%`} />
                <Metric label="Inputs" value={`${scenario.inputs.additional_weekly_hours >= 0 ? '+' : ''}${scenario.inputs.additional_weekly_hours}h · ${scenario.inputs.headcount_change >= 0 ? '+' : ''}${scenario.inputs.headcount_change} people`} />
              </div>
            </article>
          ))}
          {!loading && scenarios.length === 0 && <p className="rounded-xl border border-dashed border-[#dce3ed] px-4 py-10 text-center text-[10px] text-[#71809a]">No saved scenarios yet.</p>}
          {loading && <p className="py-8 text-center text-[10px] text-[#71809a]">Loading scenarios…</p>}
        </div>
      </div>
    </AppShell>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-md bg-[#f7f9fc] p-2.5"><p className="text-[8px] uppercase tracking-[.06em] text-[#8290a5]">{label}</p><p className="mt-1 text-[10px] font-semibold text-[#102a55]">{value}</p></div>
}
