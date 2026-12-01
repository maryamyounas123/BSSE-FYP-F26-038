'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronDown, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import { Modal, Toast, inputCls, labelCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { cn } from '@/lib/utils'

type ProjectStatus = 'planning' | 'active' | 'completed' | 'on-hold'
type Project = {
  id: number
  name: string
  start_date: string | null
  end_date: string | null
  budget: number | null
  status: ProjectStatus
  allocated_hours: number
  people_count: number
}

type ProjectForm = {
  name: string
  start_date: string
  end_date: string
  budget: string
  status: ProjectStatus
}

const statuses: ProjectStatus[] = ['planning', 'active', 'on-hold', 'completed']
const statusStyles: Record<ProjectStatus, string> = {
  planning: 'bg-[#edf4ff] text-[#2868e8]',
  active: 'bg-[#e8fbf2] text-[#11a875]',
  'on-hold': 'bg-[#fff7e8] text-[#e49a1b]',
  completed: 'bg-[#f1f4f8] text-[#71809a]',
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
  return {
    id,
    name: value.name,
    start_date: value.start_date ? String(value.start_date).slice(0, 10) : null,
    end_date: value.end_date ? String(value.end_date).slice(0, 10) : null,
    budget: value.budget === null ? null : Number(value.budget),
    status: status as ProjectStatus,
    allocated_hours: Number(value.allocated_hours ?? 0),
    people_count: Number(value.people_count ?? 0),
  }
}

function ProjectsContent() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const { can } = useWorkspacePermissions()
  const [projects, setProjects] = useState<Project[]>([])
  const [query, setQuery] = useState('')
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
  })
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const fetchProjects = useCallback(async () => {
      const response = await fetch('/api/projects')
      const data = await response.json()
      if (!response.ok || !data.success || !Array.isArray(data.projects)) {
        throw new Error(data.message || 'Could not load projects.')
      }
      return data.projects.map((project: Record<string, unknown>) => parseProject(project))
  }, [])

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
      (!q || project.name.toLowerCase().includes(q)),
    )
  }, [projects, query, statusFilter])

  function openCreate() {
    setEditing(null)
    setForm({ name: '', start_date: '', end_date: '', budget: '', status: 'planning' })
    setFormOpen(true)
  }

  function openEdit(project: Project) {
    setEditing(project)
    setForm({
      name: project.name,
      start_date: project.start_date ?? '',
      end_date: project.end_date ?? '',
      budget: project.budget === null ? '' : String(project.budget),
      status: project.status,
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
          <p className="mt-1 text-[11px] text-[#71809a]">Manage organization projects and review recorded team allocations.</p>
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
          <label className="relative w-full sm:w-[160px]">
            <span className="sr-only">Filter by project status</span>
            <select value={statusFilter} onChange={(event) => setStatus(event.target.value)} className={cn(inputCls, 'appearance-none pr-8')}>
              <option value="all">All statuses</option>
              {statuses.map((status) => <option key={status} value={status}>{status.replace('-', ' ')}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
          </label>
        </div>

        {error && (
          <div className="border-t border-[#eef1f5] px-4 py-8 text-center">
            <p className="text-[11px] text-red-600">{error}</p>
            <button type="button" onClick={() => void loadProjects()} className="mt-3 text-[10px] font-medium text-[#2868e8] hover:underline">Try again</button>
          </div>
        )}
        {!error && (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] border-collapse text-left">
              <thead>
                <tr className="bg-[#f7f9fc] text-[8px] font-bold tracking-[.08em] text-[#8290a5]">
                  <th scope="col" className="px-4 py-3">PROJECT</th>
                  <th scope="col" className="px-4 py-3">STATUS</th>
                  <th scope="col" className="px-4 py-3">DATES</th>
                  <th scope="col" className="px-4 py-3">BUDGET</th>
                  <th scope="col" className="px-4 py-3">TEAM</th>
                  <th scope="col" className="px-4 py-3 text-right">ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((project) => (
                  <tr key={project.id} className="border-t border-[#eef1f5] transition-colors hover:bg-[#fafbfd]">
                    <td className="px-4 py-3">
                      <p className="text-[11px] font-semibold text-[#102a55]">{project.name}</p>
                      <p className="mt-0.5 text-[9px] text-[#8290a5]">{project.allocated_hours}h allocated across all recorded weeks</p>
                    </td>
                    <td className="px-4 py-3">
                      <span className={cn('inline-flex rounded-full px-2 py-1 text-[9px] font-medium capitalize', statusStyles[project.status])}>
                        {project.status.replace('-', ' ')}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[10px] text-[#3b5a8c]">{formatDate(project.start_date)} – {formatDate(project.end_date)}</td>
                    <td className="px-4 py-3 text-[10px] text-[#182d51]">{formatBudget(project.budget)}</td>
                    <td className="px-4 py-3 text-[10px] text-[#3b4f70]">{project.people_count} {project.people_count === 1 ? 'person' : 'people'}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        {can('projects.manage') && <> <button type="button" aria-label={`Edit ${project.name}`} onClick={() => openEdit(project)} className="rounded p-1.5 text-[#2868e8] hover:bg-[#edf4ff]">
                          <Pencil className="size-3.5" />
                        </button>
                        <button type="button" aria-label={`Delete ${project.name}`} onClick={() => void deleteProject(project)} className="rounded p-1.5 text-[#ea5263] hover:bg-[#fff0f1]">
                          <Trash2 className="size-3.5" />
                        </button></>}
                      </div>
                    </td>
                  </tr>
                ))}
                {loading && (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-[11px] text-[#71809a]">Loading projects…</td></tr>
                )}
                {!loading && filtered.length === 0 && (
                  <tr><td colSpan={6} className="px-4 py-10 text-center text-[11px] text-[#71809a]">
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
        <ProjectFormFields form={form} onChange={setForm} />
      </Modal>
      <Toast message={toast} onClose={() => setToast(null)} />
    </div>
  )
}

function ProjectFormFields({ form, onChange }: { form: ProjectForm; onChange: (form: ProjectForm) => void }) {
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
