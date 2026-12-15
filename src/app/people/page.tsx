'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Plus, Search, Users } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { cardCls, inputCls, primaryBtn, Toast } from '@/components/modal'
import { cn } from '@/lib/utils'
import { EMPLOYEE_JOB_TITLES } from '@/lib/employee-catalog'
import {
  fetchEmployeeDirectory,
  initialsOf,
  type EmployeeDirectoryItem,
} from '@/lib/people-data'
import type { DirectoryStatus as Status } from '@/lib/people-data'

const jobTitles = EMPLOYEE_JOB_TITLES

const statusCls: Record<Status, string> = {
  Overbooked: 'bg-[#fff0f1] text-[#ea5263]',
  Available: 'bg-[#edf4ff] text-[#2868e8]',
  Allocated: 'bg-[#edf4ff] text-[#2868e8]',
}

export default function PeoplePage() {
  const [people, setPeople] = useState<EmployeeDirectoryItem[]>([])
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'error'>('loading')
  const [loadError, setLoadError] = useState('Could not load employees.')
  const [reloadKey, setReloadKey] = useState(0)
  const [canManagePeople, setCanManagePeople] = useState(false)
  const [canInviteUsers, setCanInviteUsers] = useState(false)
  const [creating, setCreating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [newEmployee, setNewEmployee] = useState<{ name: string; role: string; department: string; weekly_capacity: string }>({ name: '', role: jobTitles[0].title, department: jobTitles[0].department, weekly_capacity: '40' })
  const [toast, setToast] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const teams = useMemo(() => ['All teams', ...Array.from(new Set(people.map((p) => p.team)))], [people])
  const [team, setTeam] = useState('All teams')

  useEffect(() => {
    let cancelled = false
    fetchEmployeeDirectory()
      .then((employees) => {
        if (cancelled) return
        setPeople(employees)
        setLoadState('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setLoadError(error instanceof Error ? error.message : 'Could not load employees.')
        setLoadState('error')
      })
    return () => {
      cancelled = true
    }
  }, [reloadKey])



  useEffect(() => {
    let active = true
    fetch('/api/me/permissions', { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return
        const body = await response.json()
        if (active) {
          setCanManagePeople(Array.isArray(body.permissions) && body.permissions.includes('people.manage'))
          setCanInviteUsers(Array.isArray(body.permissions) && body.permissions.includes('users.manage') && body.permissions.includes('users.view'))
        }
      })
      .catch((error: unknown) => {
        console.error('People page permission lookup error:', error)
      })
    return () => {
      active = false
    }
  }, [])

  async function createEmployee(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSaving(true)
    try {
      const response = await fetch('/api/employees', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        cache: 'no-store',
        body: JSON.stringify({
          ...newEmployee,
          name: newEmployee.name.trim(),
          role: newEmployee.role.trim(),
          weekly_capacity: Number(newEmployee.weekly_capacity),
        }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not create employee.')
      const createdId = String(body.employee?.id ?? '')
      const refreshed = await fetchEmployeeDirectory()
      setPeople(refreshed)
      setLoadState('ready')
      setCreating(false)
      setNewEmployee({ name: '', role: jobTitles[0].title, department: jobTitles[0].department, weekly_capacity: '40' })
      setToast(createdId && refreshed.some((employee) => employee.id === createdId)
        ? 'Employee profile created and added to the People directory.'
        : 'Employee was saved, but the People directory did not return the new profile. Check the employee list API and workspace scope.')
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not create employee.')
      if (loadState !== 'error') setReloadKey((key) => key + 1)
    } finally {
      setSaving(false)
    }
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return people.filter(
      (p) =>
        (team === 'All teams' || p.team === team) &&
        (!q || p.name.toLowerCase().includes(q) || p.skills.toLowerCase().includes(q) || p.role.toLowerCase().includes(q)),
    )
  }, [people, query, team])

  return (
    <AppShell active="People">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">People</h1>
            <p className="mt-1 text-[11px] text-[#71809a]">Skills, teams and current utilisation for your delivery organisation.</p>
          </div>
          <div className="flex gap-2">
            {canManagePeople && <button type="button" onClick={() => setCreating(true)} className={primaryBtn}><Plus className="size-3.5" /> Add employee</button>}
            {canInviteUsers && <Link href="/users" className={primaryBtn}>Invite person</Link>}
          </div>
        </div>

        <section className={cn(cardCls, 'mt-6 p-0')}>
          <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
            <label className="relative w-full sm:w-[215px]">
              <span className="sr-only">Search people or skills</span>
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#8290a5]" />
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search people or skills" className={cn(inputCls, 'pl-8')} />
            </label>
            <label className="relative w-full sm:w-[110px]">
              <span className="sr-only">Team</span>
              <select value={team} onChange={(e) => setTeam(e.target.value)} className={cn(inputCls, 'appearance-none pr-7')}>
                {teams.map((t) => <option key={t}>{t}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
            </label>
          </div>

          {loadState === 'error' && (
            <div className="border-t border-[#e8edf4] px-4 py-8 text-center">
              <p className="text-[11px] font-medium text-[#102a55]">{loadError}</p>
              <button
                type="button"
                onClick={() => {
                  setLoadState('loading')
                  setReloadKey((key) => key + 1)
                }}
                className="mt-2 text-[10px] font-medium text-[#2868e8] hover:underline"
              >
                Try again
              </button>
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-left">
              <thead className="bg-[#f7f9fc]">
                <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
                  <th className="px-4 py-2.5">Name</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Team</th>
                  <th className="px-4 py-2.5">Skills</th>
                  <th className="px-4 py-2.5">Workspace account</th>
                  <th className="px-4 py-2.5">Utilisation</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5"><span className="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((p) => (
                  <tr key={p.id} className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70] transition-colors hover:bg-[#fafbfd]">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        <span className="grid size-7 place-items-center rounded-full bg-[#edf4ff] text-[8px] font-bold text-[#2868e8]">{initialsOf(p.name)}</span>
                        <Link href={`/people/${p.id}`} className="text-[10px] font-semibold text-[#102a55] hover:text-[#2868e8] hover:underline">{p.name}</Link>
                      </div>
                    </td>
                    <td className="px-4 py-3">{p.role}</td>
                    <td className="px-4 py-3">{p.team}</td>
                    <td className="px-4 py-3">{p.skills}</td>
                    <td className="px-4 py-3">{p.accountEmail ? <div><span className="font-medium text-[#102a55]">{p.accountEmail}</span><span className="mt-0.5 block text-[8px] text-[#8290a5]">{p.accountRole ?? 'Linked account'}</span></div> : <span className="text-[#8290a5]">No login linked</span>}</td>
                    <td className={cn('px-4 py-3', (p.utilisation === null || p.utilisation > 100) && 'text-[#ea5263]')}>
                      {p.utilisation === null ? 'No capacity' : `${p.utilisation.toFixed(1)}%`}
                    </td>
                    <td className="px-4 py-3">
                      <span className={cn('rounded-full px-2 py-1 text-[8px] font-semibold', statusCls[p.status])}>{p.status}</span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link href={`/people/${p.id}`} aria-label={`View profile of ${p.name}`} className="text-[10px] font-medium text-[#2868e8] hover:underline">View Profile</Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {filtered.length === 0 && (
              <div className="flex flex-col items-center gap-2 border-t border-[#e8edf4] px-4 py-10 text-center">
                <Users className="size-5 text-[#a7b1c1]" />
                <p className="text-[11px] font-medium text-[#102a55]">
                  {loadState === 'loading' ? 'Loading people…' : loadState === 'error' ? 'People could not be loaded.' : 'No people match your search'}
                </p>
                <button className="text-[10px] font-medium text-[#2868e8] hover:underline" onClick={() => { setQuery(''); setTeam(teams[0]) }}>
                  Clear filters
                </button>
              </div>
            )}
          </div>
        </section>
      </div>
      {creating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102a55]/30 p-4">
          <form onSubmit={createEmployee} className="w-full max-w-[440px] rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-[15px] font-semibold text-[#102a55]">Add employee profile</h2>
            <p className="mt-1 text-[10px] text-[#71809a]">This profile will be saved to your workspace and available for project allocation.</p>
            <label className="mt-4 block text-[9px] font-semibold text-[#71809a]">Full name<input required minLength={2} maxLength={100} value={newEmployee.name} onChange={(e) => setNewEmployee((current) => ({ ...current, name: e.target.value }))} className={cn(inputCls, 'mt-1')} /></label>
            <label className="mt-3 block text-[9px] font-semibold text-[#71809a]">Job title<select required value={newEmployee.role} onChange={(e) => { const selected = jobTitles.find((item) => item.title === e.target.value) ?? jobTitles[0]; setNewEmployee((current) => ({ ...current, role: selected.title, department: selected.department })) }} className={cn(inputCls, 'mt-1')}><option value="" disabled>Select job title</option>{jobTitles.map((item) => <option key={item.title} value={item.title}>{item.title}</option>)}</select></label>
            <label className="mt-3 block text-[9px] font-semibold text-[#71809a]">Department<input readOnly value={newEmployee.department} className={cn(inputCls, 'mt-1 bg-[#f7f9fc]')} /><span className="mt-1 block text-[8px] font-normal text-[#8290a5]">Department is assigned automatically from the selected job title.</span></label>
            <label className="mt-3 block text-[9px] font-semibold text-[#71809a]">Weekly capacity (hours)<input required type="number" min={1} max={168} value={newEmployee.weekly_capacity} onChange={(e) => setNewEmployee((current) => ({ ...current, weekly_capacity: e.target.value }))} className={cn(inputCls, 'mt-1')} /></label>
            <div className="mt-5 flex justify-end gap-2"><button type="button" disabled={saving} onClick={() => setCreating(false)} className="h-8 rounded-md border border-[#dfe7f1] px-3 text-[10px] font-semibold text-[#3b4f70]">Cancel</button><button disabled={saving} className="h-8 rounded-md bg-[#2868e8] px-3 text-[10px] font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Create profile'}</button></div>
          </form>
        </div>
      )}
      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}