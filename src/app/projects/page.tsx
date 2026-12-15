'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronDown, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import { Modal, Toast, inputCls, labelCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { cn } from '@/lib/utils'

type ProjectStatus = 'planning' | 'active' | 'completed' | 'on-hold'
type HealthStatus = 'green' | 'amber' | 'red' | 'unknown'
type ProjectHealth = {
  status: HealthStatus
  compositeScore: number
  reasons: string[]
}
type Project = {
  id: number
  name: string
  start_date: string | null
  end_date: string | null
  budget: number | null
  status: ProjectStatus
  allocated_hours: number
  people_count: number
  manager_ids: number[]
  manager_names: string[]
  health?: ProjectHealth
}

type ManagerOption = {
  id: number
  name: string
  email: string
  role: string
}

type ProjectForm = {
  name: string
  start_date: string
  end_date: string
  budget: string
  status: ProjectStatus
  manager_ids: number[]
}

const statuses: ProjectStatus[] = ['planning', 'active', 'on-hold', 'completed']
const statusStyles: Record<ProjectStatus, string> = {
  planning: 'bg-[#edf4ff] text-[#2868e8]',
  active: 'bg-[#e8fbf2] text-[#11a875]',
  'on-hold': 'bg-[#fff7e8] text-[#e49a1b]',
  completed: 'bg-[#f1f4f8] text-[#71809a]',
}

const healthStyles: Record<HealthStatus, { badge: string; dot: string; label: string }> = {
  green: { badge: 'bg-[#e8fbf2] text-[#0e8a60]', dot: 'bg-[#11a875]', label: 'Green' },
  amber: { badge: 'bg-[#fff7e8] text-[#b7791f]', dot: 'bg-[#e49a1b]', label: 'Amber' },
  red: { label: 'Red', badge: 'bg-[#fff0f1] text-[#b42333]', dot: 'bg-[#ea5263]' },
  unknown: { label: 'Unknown', badge: 'bg-[#f1f5f9] text-[#475569]', dot: 'bg-[#64748b]' },
}

function formatDate(value: string | null) {
  if (!value) return '—'
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function formatBudget(value: number | null) {
  if (value === null) return 'Not set'
  return new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    maximumFractionDigits: 0,
  }).format(value)
}

function parseProject(value: Record<string, unknown>): Project {
  const id = Number(value.id)
  const status = value.status
  if (!Number.isSafeInteger(id) || id <= 0 ||
      typeof value.name !== 'string' ||
      typeof status !== 'string' || !statuses.includes(status as ProjectStatus)) {
    throw new Error('The projects API returned an invalid project.')
  }
  const rawHealth = value.health as Record<string, unknown> | undefined
  const hStatus = rawHealth?.status
  const health: ProjectHealth | undefined =
    rawHealth && (hStatus === 'green' || hStatus === 'amber' || hStatus === 'red' || hStatus === 'unknown')
      ? {
          status: hStatus,
          compositeScore: Number(rawHealth.compositeScore ?? 100),
          reasons: Array.isArray(rawHealth.reasons) ? rawHealth.reasons.map(String) : [],
        }
      : undefined

  return {
    id,
    name: value.name,
    start_date: value.start_date ? String(value.start_date).slice(0, 10) : null,
    end_date: value.end_date ? String(value.end_date).slice(0, 10) : null,
    budget: value.budget === null ? null : Number(value.budget),
    status: status as ProjectStatus,
    allocated_hours: Number(value.allocated_hours ?? 0),
    people_count: Number(value.people_count ?? 0),
    manager_ids: Array.isArray(value.manager_ids) ? value.manager_ids.map(Number) : [],
    manager_names: Array.isArray(value.manager_names) ? value.manager_names.map(String) : [],
    health,
  }
}

function ProjectsContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { can } = useWorkspacePermissions()
  const [projects, setProjects] = useState<Project[]>([])
  const [managers, setManagers] = useState<ManagerOption[]>([])
  const [query, setQuery] = useState('')
  const [healthFilter, setHealthFilter] = useState<'all' | HealthStatus>('all')
  const requestedFilter = searchParams.get('status') ?? searchParams.get('health')
  const statusFilter = requestedFilter === 'healthy'
    ? 'active'
    : requestedFilter === 'watch' || requestedFilter === 'at-risk'
      ? 'on-hold'
      : requestedFilter && statuses.includes(requestedFilter as ProjectStatus)
        ? requestedFilter
        : 'all'
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Project | null>(null)
  const [form, setForm] = useState<ProjectForm>({
    name: '',
    start_date: '',
    end_date: '',
    budget: '',
    status: 'planning',
    manager_ids: [],
  })
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const fetchProjects = useCallback(async () => {
    const response = await fetch('/api/projects', { cache: 'no-store' })
    const data = await response.json()
    if (!response.ok || !data.success || !Array.isArray(data.projects)) {
      throw new Error(data.message || 'Could not load projects.')
    }
    return data.projects.map((project: Record<string, unknown>) => parseProject(project))
  }, [])

  const loadManagers = useCallback(async () => {
    if (!can('users.view')) return []
    try {
      const res = await fetch('/api/users', { cache: 'no-store' })
      if (!res.ok) return []
      const data: { users?: Array<{ id: number; name: string; email: string; role: string; status: string }> } = await res.json()
      if (!data?.users) return []
      return data.users
        .filter((u) => u.status === 'Active' && u.role === 'Project Manager')
        .map((u) => ({ id: Number(u.id), name: u.name, email: u.email, role: u.role }))
    } catch {
      return []
    }
  }, [can])

  useEffect(() => {
    let cancelled = false
    fetchProjects()
      .then((items) => { if (!cancelled) setProjects(items) })
      .catch((loadError: unknown) => {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : 'Could not load projects.')
      })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true }
  }, [fetchProjects])

  useEffect(() => {
    let cancelled = false
    loadManagers().then((items) => {
      if (!cancelled) setManagers(items)
    })
    return () => { cancelled = true }
  }, [loadManagers])

  const loadProjects = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setProjects(await fetchProjects())
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load projects.')
    } finally {
      setLoading(false)
    }
  }, [fetchProjects])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return projects.filter((project) =>
      (statusFilter === 'all' || project.status === statusFilter) &&
      (healthFilter === 'all' || project.health?.status === healthFilter) &&
      (!q || project.name.toLowerCase().includes(q)),
    )
  }, [projects, query, statusFilter, healthFilter])

  function openCreate() {
    loadManagers().then(setManagers)
    setEditing(null)
    setForm({ name: '', start_date: '', end_date: '', budget: '', status: 'planning', manager_ids: [] })
    setFormOpen(true)
  }

  function openEdit(project: Project) {
    loadManagers().then(setManagers)
    setEditing(project)
    setForm({
      name: project.name,
      start_date: project.start_date ?? '',
      end_date: project.end_date ?? '',
      budget: project.budget === null ? '' : String(project.budget),
      status: project.status,
      manager_ids: project.manager_ids,
    })
    setFormOpen(true)
  }

  async function saveProject() {
    const budget = form.budget.trim() ? Number(form.budget) : null
    if (!form.name.trim() || (budget !== null && (!Number.isFinite(budget) || budget < 0))) {
      setToast('Enter a project name and a valid non-negative budget.')
      return
    }
    if (form.start_date && form.end_date && form.end_date < form.start_date) {
      setToast('End date cannot be before start date.')
      return
    }
    setSaving(true)
    try {
      const response = await fetch(editing ? `/api/projects/${editing.id}` : '/api/projects', {
        method: editing ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: form.name,
          start_date: form.start_date || null,
          end_date: form.end_date || null,
          budget,
          status: form.status,
          manager_ids: form.manager_ids,
        }),
      })
      const data = await response.json()
      if (!response.ok || !data.success) throw new Error(data.message || 'Could not save project.')
      setFormOpen(false)
      setEditing(null)
      setToast(editing ? 'Project updated.' : 'Project created.')
      await loadProjects()
    } catch (saveError) {
      setToast(saveError instanceof Error ? saveError.message : 'Could not save project.')
    } finally {
      setSaving(false)
    }
  }

  async function deleteProject(project: Project) {
    if (!window.confirm(`Delete "${project.name}"? Projects with linked allocations cannot be deleted.`)) return
    try {
      const response = await fetch(`/api/projects/${project.id}`, { method: 'DELETE' })
      const data = await response.json()
      if (!response.ok || !data.success) throw new Error(data.message || 'Could not delete project.')
      setToast('Project deleted.')
      await loadProjects()
    } catch (deleteError) {
      setToast(deleteError instanceof Error ? deleteError.message : 'Could not delete project.')
    }
  }

  function setStatus(value: string) {
    router.replace(value === 'all' ? '/projects' : `/projects?status=${value}`, { scroll: false })
  }

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">Projects</h1>
          <p className="mt-1 text-[11px] text-[#71809a]">Manage organization projects, unified health scores, and recorded team allocations.</p>
        </div>
        {can('projects.manage') && <button type="button" onClick={openCreate} className={cn(primaryBtn, 'self-start')}>
          <Plus className="size-3.5" />
          New project
        </button>}
      </div>

      <section className="mt-6 overflow-hidden rounded-xl border border-[#e8edf4] bg-white shadow-[0_3px_12px_rgba(33,59,95,.04)]">
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <label className="relative w-full sm:max-w-[260px]">
            <span className="sr-only">Search projects</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#a7b1c1]" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search projects"
              className={cn(inputCls, 'pl-8')}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <label className="relative w-full sm:w-[150px]">
              <span className="sr-only">Filter by portfolio health</span>
              <select
                value={healthFilter}
                onChange={(event) => setHealthFilter(event.target.value as 'all' | HealthStatus)}
                className={cn(inputCls, 'appearance-none pr-8')}
              >
                <option value="all">All health</option>
                <option value="green">Green (Healthy)</option>
                <option value="amber">Amber (Watch)</option>
                <option value="red">Red (At Risk)</option>
              <option value="unknown">Unknown</option>
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
            </label>
            <label className="relative w-full sm:w-[160px]">
              <span className="sr-only">Filter by project status</span>
              <select value={statusFilter} onChange={(event) => setStatus(event.target.value)} className={cn(inputCls, 'appearance-none pr-8')}>
                <option value="all">All statuses</option>
                {statuses.map((status) => <option key={status} value={status}>{status.replace('-', ' ')}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
            </label>
          </div>
        </div>

        {error && (
          <div className="border-t border-[#eef1f5] px-4 py-8 text-center">
            <p className="text-[11px] text-red-600">{error}</p>
            <button type="button" onClick={() => void loadProjects()} className="mt-3 text-[10px] font-medium text-[#2868e8] hover:underline">Try again</button>
          </div>
        )}
        {!error && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] border-collapse text-left">
              <thead>
                <tr className="bg-[#f7f9fc] text-[8px] font-bold tracking-[.08em] text-[#8290a5]">
                  <th scope="col" className="px-4 py-3">PROJECT</th>
                  <th scope="col" className="px-4 py-3">HEALTH</th>
                  <th scope="col" className="px-4 py-3">STATUS</th>
                  <th scope="col" className="px-4 py-3">DATES</th>
                  <th scope="col" className="px-4 py-3">BUDGET</th>
                  <th scope="col" className="px-4 py-3">PROJECT MANAGER</th>
                  <th scope="col" className="px-4 py-3">TEAM</th>
                  <th scope="col" className="px-4 py-3 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((project) => {
                  const hs = project.health ? healthStyles[project.health.status] : null
                  return (
                    <tr key={project.id} className="border-t border-[#eef1f5] transition-colors hover:bg-[#fafbfd]">
                      <td className="px-4 py-3">
                        <Link href={`/projects/overview?project_id=${project.id}`} className="text-[11px] font-semibold text-[#102a55] hover:text-[#2868e8] hover:underline">
                          {project.name}
                        </Link>
                        <p className="mt-0.5 text-[9px] text-[#8290a5]">{project.allocated_hours}h allocated across all recorded weeks</p>
                      </td>
                      <td className="px-4 py-3">
                        {project.health && hs ? (
                          <span
                            title={project.health.reasons.join(' · ')}
                            className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-[9px] font-semibold', hs.badge)}
                          >
                            <span className={cn('size-1.5 rounded-full', hs.dot)} />
                            {hs.label} · {Math.round(project.health.compositeScore)}%
                          </span>
                        ) : (
                          <span className="text-[9px] text-[#9aa6b8]">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className={cn('inline-flex rounded-full px-2 py-1 text-[9px] font-medium capitalize', statusStyles[project.status])}>
                          {project.status.replace('-', ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-[10px] text-[#3b5a8c]">{formatDate(project.start_date)} – {formatDate(project.end_date)}</td>
                      <td className="px-4 py-3 text-[10px] text-[#182d51]">{formatBudget(project.budget)}</td>
                      <td className="px-4 py-3 text-[10px] text-[#3b4f70]">
                        {project.manager_names.length > 0 ? project.manager_names.join(', ') : <span className="text-[#9aa6b8]">Unassigned</span>}
                      </td>
                      <td className="px-4 py-3 text-[10px] text-[#3b4f70]">{project.people_count} {project.people_count === 1 ? 'person' : 'people'}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-2">
                          <Link
                            href={`/projects/delivery-risk?project_id=${project.id}`}
                            className="rounded border border-[#dce3ed] bg-[#f7f9fc] px-2 py-1 text-[9px] font-semibold text-[#102a55] hover:border-[#2868e8] hover:text-[#2868e8]"
                          >
                            Delivery risk
                          </Link>
                          {can('projects.manage') && <> <button type="button" aria-label={`Edit ${project.name}`} onClick={() => openEdit(project)} className="rounded p-1.5 text-[#2868e8] hover:bg-[#edf4ff]">
                            <Pencil className="size-3.5" />
                          </button>
                          <button type="button" aria-label={`Delete ${project.name}`} onClick={() => void deleteProject(project)} className="rounded p-1.5 text-[#ea5263] hover:bg-[#fff0f1]">
                            <Trash2 className="size-3.5" />
                          </button></>}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {loading && (
                  <tr><td colSpan={8} className="px-4 py-10 text-center text-[11px] text-[#71809a]">Loading projects…</td></tr>
                )}
                {!loading && filtered.length === 0 && (
                  <tr><td colSpan={8} className="px-4 py-10 text-center text-[11px] text-[#71809a]">
                    {projects.length === 0 ? 'No projects have been created yet.' : 'No projects match your filters.'}
                  </td></tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit project' : 'New project'}
        description="Project information is saved to this organization."
        footer={
          <>
            <button type="button" onClick={() => setFormOpen(false)} className={secondaryBtn}>Cancel</button>
            <button type="button" disabled={saving} onClick={() => void saveProject()} className={primaryBtn}>{saving ? 'Saving…' : 'Save project'}</button>
          </>
        }
      >
        <ProjectFormFields form={form} onChange={setForm} managers={managers} />
      </Modal>
      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  )
}

type RoleNeed = { role: string; count: number; hours_per_week: number }
type FeasibilityAdvisory = {
  feasible_on_time: boolean
  on_time_probability: number
  delay_probability: number
  duration_weeks: number
  recommended_weeks: number
  extra_weeks_needed: number
  realistic_end_date: string
  given_budget: number
  projected_total_cost: number
  internal_team_cost: number
  contract_hiring_cost: number
  budget_sufficient: boolean
  budget_increase_needed: number
  coverage_pct: number
  summary_verdict: string
  hiring_prescriptions: Array<{ role: string; contract_hires: number; duration_weeks: number; estimated_contract_cost: number; message: string }>
  matched_internal_members: Array<{ name: string; role: string; assigned_hours_per_week: number }>
}

function ProjectFormFields({
  form,
  onChange,
  managers,
}: {
  form: ProjectForm
  onChange: (form: ProjectForm) => void
  managers: ManagerOption[]
}) {
  const [rolesNeeded, setRolesNeeded] = useState<RoleNeed[]>([
    { role: 'Backend Developer', count: 2, hours_per_week: 35 },
    { role: 'QA Engineer', count: 1, hours_per_week: 25 },
  ])
  const [advisory, setAdvisory] = useState<FeasibilityAdvisory | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [advisorErr, setAdvisorErr] = useState<string | null>(null)

  async function runFeasibilityCheck() {
    setAnalyzing(true)
    setAdvisorErr(null)
    try {
      const res = await fetch('/api/projects/feasibility', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          start_date: form.start_date,
          end_date: form.end_date,
          budget: Number(form.budget || 0),
          roles: rolesNeeded,
        }),
      })
      const data = await res.json()
      if (!res.ok || !data.success) throw new Error(data.message || 'Feasibility check failed')
      setAdvisory(data.advisory)
    } catch (e) {
      setAdvisorErr(e instanceof Error ? e.message : 'Could not run ML feasibility check')
    } finally {
      setAnalyzing(false)
    }
  }

  const selectedManagers = managers.filter((m) => form.manager_ids.includes(m.id))
  const unselectedManagers = managers.filter((m) => !form.manager_ids.includes(m.id))

  const handleSelectManager = (value: string) => {
    if (!value) {
      onChange({ ...form, manager_ids: [] })
      return
    }
    const id = Number(value)
    if (!Number.isSafeInteger(id) || id <= 0) return
    if (!form.manager_ids.includes(id)) {
      onChange({ ...form, manager_ids: [...form.manager_ids, id] })
    }
  }

  const removeManager = (id: number) => {
    onChange({
      ...form,
      manager_ids: form.manager_ids.filter((item) => item !== id),
    })
  }

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="project-name" className={labelCls}>Project name</label>
        <input id="project-name" maxLength={150} className={inputCls} value={form.name} onChange={(event) => onChange({ ...form, name: event.target.value })} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="project-start" className={labelCls}>Start date</label>
          <input id="project-start" type="date" className={inputCls} value={form.start_date} onChange={(event) => onChange({ ...form, start_date: event.target.value })} />
        </div>
        <div>
          <label htmlFor="project-end" className={labelCls}>End date</label>
          <input id="project-end" type="date" className={inputCls} value={form.end_date} onChange={(event) => onChange({ ...form, end_date: event.target.value })} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="project-budget" className={labelCls}>Budget (PKR)</label>
          <input id="project-budget" type="number" min="0" step="0.01" className={inputCls} value={form.budget} onChange={(event) => onChange({ ...form, budget: event.target.value })} />
        </div>
        <div>
          <label htmlFor="project-status" className={labelCls}>Status</label>
          <select id="project-status" className={inputCls} value={form.status} onChange={(event) => onChange({ ...form, status: event.target.value as ProjectStatus })}>
            {statuses.map((status) => <option key={status} value={status}>{status.replace('-', ' ')}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label htmlFor="project-manager-select" className={labelCls}>Project Manager</label>
        <div className="relative">
          <select
            id="project-manager-select"
            value={selectedManagers.length === 1 ? String(selectedManagers[0].id) : ''}
            onChange={(event) => handleSelectManager(event.target.value)}
            className={cn(inputCls, 'appearance-none pr-8')}
          >
            <option value="">
              {managers.length === 0
                ? 'No Project Managers available'
                : selectedManagers.length > 0
                  ? 'Add another Project Manager…'
                  : 'Select Project Manager'}
            </option>
            {(selectedManagers.length === 1 ? managers : unselectedManagers).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name} ({m.email})
              </option>
            ))}
          </select>
          <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
        </div>
        {selectedManagers.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {selectedManagers.map((m) => (
              <span
                key={m.id}
                className="inline-flex items-center gap-1 rounded-full bg-[#edf4ff] px-2.5 py-1 text-[9px] font-medium text-[#2868e8]"
              >
                {m.name}
                <button
                  type="button"
                  aria-label={`Remove ${m.name}`}
                  onClick={() => removeManager(m.id)}
                  className="rounded-full p-0.5 hover:bg-[#dce8ff]"
                >
                  <X className="size-2.5" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="rounded-lg border border-[#dce3ed] bg-[#f7f9fc] p-3">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] font-semibold text-[#102a55]">Required Roles & Scope (For AI Feasibility)</p>
            <p className="text-[8.5px] text-[#71809a]">Specify roles needed so the ML model can check internal capacity, budget & contract hiring needs.</p>
          </div>
          <button
            type="button"
            onClick={() => setRolesNeeded([...rolesNeeded, { role: 'Frontend Developer', count: 1, hours_per_week: 30 }])}
            className="rounded border border-[#dce3ed] bg-white px-2 py-1 text-[9px] font-semibold text-[#2868e8] hover:bg-[#edf4ff]"
          >
            + Add role
          </button>
        </div>

        <div className="mt-2 space-y-1.5">
          {rolesNeeded.map((r, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-1.5">
              <input
                value={r.role}
                onChange={(e) => {
                  const next = [...rolesNeeded]
                  next[idx] = { ...r, role: e.target.value }
                  setRolesNeeded(next)
                }}
                placeholder="Role (e.g. Backend, QA)"
                className={cn(inputCls, 'col-span-6 h-7 text-[9.5px]')}
              />
              <input
                type="number"
                min={1}
                value={r.count}
                onChange={(e) => {
                  const next = [...rolesNeeded]
                  next[idx] = { ...r, count: Math.max(1, Number(e.target.value)) }
                  setRolesNeeded(next)
                }}
                title="People count"
                className={cn(inputCls, 'col-span-2 h-7 text-[9.5px]')}
              />
              <input
                type="number"
                min={4}
                max={60}
                value={r.hours_per_week}
                onChange={(e) => {
                  const next = [...rolesNeeded]
                  next[idx] = { ...r, hours_per_week: Math.max(4, Number(e.target.value)) }
                  setRolesNeeded(next)
                }}
                title="Hours/week per person"
                className={cn(inputCls, 'col-span-3 h-7 text-[9.5px]')}
              />
              <button
                type="button"
                onClick={() => setRolesNeeded(rolesNeeded.filter((_, i) => i !== idx))}
                className="col-span-1 flex items-center justify-center rounded text-[#ea5263] hover:bg-[#fff0f1]"
                aria-label="Remove role"
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
        </div>

        <button
          type="button"
          disabled={analyzing}
          onClick={() => void runFeasibilityCheck()}
          className="mt-2.5 w-full rounded-md bg-[#102a55] px-3 py-1.5 text-[10px] font-semibold text-white hover:bg-[#193b75] disabled:opacity-60"
        >
          {analyzing ? 'Running ML Feasibility & Capacity Simulation...' : 'AI Feasibility & Hiring Advisor (Check Deadline, Budget & Contract Needs)'}
        </button>

        {advisorErr && <p className="mt-2 text-[9px] text-[#a12d3a]">{advisorErr}</p>}

        {advisory && (
          <div className="mt-2.5 space-y-2 rounded-md border border-[#cfe0ff] bg-white p-2.5 text-[9.5px]">
            <div className="flex items-center justify-between">
              <span className={cn('rounded-full px-2 py-0.5 text-[8.5px] font-bold', advisory.feasible_on_time ? 'bg-[#e7f8ef] text-[#16794c]' : 'bg-[#fff0f1] text-[#b42333]')}>
                {advisory.feasible_on_time ? `On-Time Likely (${advisory.on_time_probability}%)` : `Deadline At Risk (${advisory.delay_probability}% delay risk)`}
              </span>
              <span className="text-[8.5px] text-[#71809a]">Internal Capacity Coverage: {advisory.coverage_pct}%</span>
            </div>

            <p className="font-medium text-[#102a55]">{advisory.summary_verdict}</p>

            <div className="grid grid-cols-2 gap-2 rounded bg-[#f7f9fc] p-2 text-[9px]">
              <div>
                <p className="text-[#71809a]">Estimated Delivery Cost</p>
                <p className="font-semibold text-[#102a55]">PKR {advisory.projected_total_cost.toLocaleString()}</p>
                {advisory.budget_increase_needed > 0 && (
                  <p className="font-semibold text-[#b42333]">+PKR {advisory.budget_increase_needed.toLocaleString()} budget increase needed</p>
                )}
              </div>
              <div>
                <p className="text-[#71809a]">Timeline Prescription</p>
                <p className="font-semibold text-[#102a55]">{advisory.duration_weeks}w requested vs {advisory.recommended_weeks}w realistic</p>
                {advisory.extra_weeks_needed > 0 && (
                  <p className="text-[#3b4f70]">Extend end date to {advisory.realistic_end_date}</p>
                )}
              </div>
            </div>

            {advisory.hiring_prescriptions.length > 0 && (
              <div className="rounded border border-[#f5d5a7] bg-[#fffaf2] p-2">
                <p className="text-[8.5px] font-bold uppercase text-[#9a5b00]">Contract Hiring Recommendation (To Keep Current Deadline)</p>
                <ul className="mt-1 list-disc pl-4 text-[9px] text-[#5c3700]">
                  {advisory.hiring_prescriptions.map((h, i) => (
                    <li key={i}>{h.message}</li>
                  ))}
                </ul>
              </div>
            )}

            {advisory.matched_internal_members.length > 0 && (
              <p className="text-[8.5px] text-[#3b4f70]">
                <strong className="text-[#102a55]">Available Internal Staff Matched:</strong>{' '}
                {advisory.matched_internal_members.map((m) => `${m.name} (${m.role}, ${m.assigned_hours_per_week}h/wk)`).join(', ')}
              </p>
            )}
          </div>
        )}
      </div>

    </div>
  )
}

export default function ProjectsPage() {
  return (
    <AppShell active="Projects">
      <Suspense fallback={null}><ProjectsContent /></Suspense>
    </AppShell>
  )
}