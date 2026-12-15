'use client'

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { AppShell } from '@/components/app-shell'

type Option = { id: number; name: string }
type Entry = {
  id: string
  employee_name: string
  project_name: string
  week_start: string
  hours: string | number
  notes: string
  status: 'submitted' | 'approved' | 'rejected'
}

function currentMonday() {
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
  return currentMonday()
}

function getServerWeekStartSnapshot() {
  return ''
}

export default function WeeklyHoursPage() {
  const [projects, setProjects] = useState<Option[]>([])
  const [employees, setEmployees] = useState<Option[]>([])
  const [entries, setEntries] = useState<Entry[]>([])
  const [projectId, setProjectId] = useState('')
  const [employeeId, setEmployeeId] = useState('')
  const defaultWeekStart = useSyncExternalStore(subscribeToWeekStart, getWeekStartSnapshot, getServerWeekStartSnapshot)
  const [weekStartOverride, setWeekStartOverride] = useState<string | null>(null)
  const weekStart = weekStartOverride ?? defaultWeekStart
  const [hours, setHours] = useState('')
  const [notes, setNotes] = useState('')
  const [permissions, setPermissions] = useState<string[]>([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const loadEntries = useCallback(async () => {
    const response = await fetch('/api/time-entries')
    const body = await response.json()
    if (!response.ok || !body.success) throw new Error(body.message || 'Could not load time entries.')
    setEntries(body.entries as Entry[])
  }, [])

  useEffect(() => {
    let active = true
    Promise.all([
      fetch('/api/time-entries/options').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load time entry options.')
        return body
      }),
      fetch('/api/me/permissions', { cache: 'no-store' }).then(async (response) => response.ok ? response.json() : { permissions: [] }),
      fetch('/api/time-entries').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load time entries.')
        return body.entries as Entry[]
      }),
    ])
      .then(([options, permissionData, loadedEntries]) => {
        if (!active) return
        setProjects(options.projects)
        setEmployees(options.employees)
        setProjectId(options.projects[0] ? String(options.projects[0].id) : '')
        setEmployeeId(options.employees[0] ? String(options.employees[0].id) : '')
        setPermissions(Array.isArray(permissionData.permissions) ? permissionData.permissions : [])
        setEntries(loadedEntries)
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load weekly hours.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const submit = async () => {
    setError(null)
    setMessage(null)
    setSaving(true)
    try {
      const response = await fetch('/api/time-entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: Number(projectId),
          ...(employeeId ? { employee_id: Number(employeeId) } : {}),
          week_start: weekStart,
          hours: Number(hours),
          notes,
        }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not save hours.')
      await loadEntries()
      setHours('')
      setNotes('')
      setMessage('Weekly hours submitted.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save hours.')
    } finally {
      setSaving(false)
    }
  }

  const decide = async (id: string, status: 'approved' | 'rejected') => {
    setError(null)
    try {
      const response = await fetch(`/api/time-entries/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not update entry.')
      await loadEntries()
      setMessage(status === 'approved' ? 'Hours approved. They are now included in Plan vs actual.' : 'Hours rejected. They are not included in Plan vs actual.')
    } catch (decisionError) {
      setError(decisionError instanceof Error ? decisionError.message : 'Could not update entry.')
    }
  }

  const canSubmitEntries = permissions.includes('time_entries.manage')
  const canApproveEntries = permissions.includes('time_entries.approve')

  return (
    <AppShell active="Weekly Hours Entry">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">Weekly hours entry</h1>
        <p className="mt-1 text-[11px] text-[#71809a]">Submit actual hours against an assigned project. Only approved entries flow into Projects → Plan vs actual; managers review submissions here.</p>
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}
        {message && <p role="status" className="mt-4 rounded-md border border-[#c9ead9] bg-[#f1fbf6] p-2 text-[10px] text-[#13744e]">{message}</p>}
        {canSubmitEntries && <section className="mt-5 grid gap-3 rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)] sm:grid-cols-2 lg:grid-cols-5">
          {canApproveEntries && (
            <label className="text-[9px] font-semibold text-[#102a55]">Team member
              <select value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]">
                {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
              </select>
            </label>
          )}
          <label className="text-[9px] font-semibold text-[#102a55]">Project
            <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]">
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
          </label>
          <label className="text-[9px] font-semibold text-[#102a55]">Week starting (Monday)
            <input type="date" value={weekStart} onChange={(event) => setWeekStartOverride(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]" />
          </label>
          <label className="text-[9px] font-semibold text-[#102a55]">Hours
            <input type="number" min="0.25" max="168" step="0.25" value={hours} onChange={(event) => setHours(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]" />
          </label>
          <label className="text-[9px] font-semibold text-[#102a55]">Notes
            <input value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]" />
          </label>
          <div className="sm:col-span-2 lg:col-span-5">
            <button type="button" disabled={saving || !projectId || !employeeId || !Number(hours) || Number(hours) > 168} onClick={() => void submit()} className="h-8 rounded-md bg-[#2868e8] px-4 text-[10px] font-semibold text-white disabled:opacity-50">
              {saving ? 'Submitting…' : 'Submit hours'}
            </button>
          </div>
        </section>}

        <section className="mt-5 overflow-hidden rounded-xl border border-[#e8edf4] bg-white shadow-[0_3px_12px_rgba(33,59,95,.04)]">
          <div className="border-b border-[#e8edf4] bg-[#f7f9fc] px-4 py-3 text-[10px] font-semibold text-[#102a55]">Submitted weekly hours</div>
          {entries.map((entry) => (
            <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 border-b border-[#eef1f5] px-4 py-3 last:border-0">
              <div>
                <p className="text-[10px] font-semibold text-[#102a55]">{entry.employee_name} · {entry.project_name}</p>
                <p className="mt-1 text-[8px] text-[#71809a]">Week of {entry.week_start} · {entry.hours}h{entry.notes ? ` · ${entry.notes}` : ''}</p>
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-[#edf4ff] px-2 py-1 text-[8px] capitalize text-[#2868e8]">{entry.status}</span>
                {canApproveEntries && entry.status === 'submitted' && <>
                  <button type="button" onClick={() => void decide(entry.id, 'approved')} className="text-[9px] font-medium text-[#13744e] hover:underline">Approve</button>
                  <button type="button" onClick={() => void decide(entry.id, 'rejected')} className="text-[9px] font-medium text-[#a12d3a] hover:underline">Reject</button>
                </>}
              </div>
            </div>
          ))}
          {!loading && entries.length === 0 && <p className="px-4 py-8 text-center text-[10px] text-[#71809a]">No weekly hours submitted yet.</p>}
          {loading && <p className="px-4 py-8 text-center text-[10px] text-[#71809a]">Loading entries…</p>}
        </section>
      </div>
    </AppShell>
  )
}
