'use client'

import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { Suspense, useCallback, useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, Pencil, Plus, UserX } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { Toast, cardCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { AddSkillModal } from '@/components/employee-profile/add-skill-modal'
import { EditProfileModal } from '@/components/employee-profile/edit-profile-modal'
import { UtilizationSection, tonePill } from '@/components/employee-profile/utilization-section'
import { cn } from '@/lib/utils'
import { formatDays, leaveDays } from '@/lib/leave-data'
import {
  fetchEmployee,
  formatCostRate,
  formatRange,
  initialsOf,
  saveEmployee,
  utilisationPct,
  utilisationTone,
  type AllocationStatus,
  type Employee,
  type EmployeePatch,
  type EmploymentStatus,
  type LeaveStatus,
  type Skill,
  type SkillLevel,
} from '@/lib/people-data'

type LoadState = { kind: 'loading' } | { kind: 'ready'; employee: Employee } | { kind: 'not-found' } | { kind: 'error' }

const employmentCls: Record<EmploymentStatus, string> = {
  Active: 'bg-[#e7f7f1] text-[#0e8a60]',
  'On Leave': 'bg-[#fff4e0] text-[#b36b00]',
  Probation: 'bg-[#edf4ff] text-[#2868e8]',
}

const allocationCls: Record<AllocationStatus, string> = {
  Active: 'bg-[#e7f7f1] text-[#0e8a60]',
  Planned: 'bg-[#edf4ff] text-[#2868e8]',
  'At Risk': 'bg-[#fff0f1] text-[#ea5263]',
  'On Hold': 'bg-[#f1f4f8] text-[#71809a]',
}

const leaveCls: Record<LeaveStatus, string> = {
  Approved: 'bg-[#e7f7f1] text-[#0e8a60]',
  Pending: 'bg-[#fff4e0] text-[#b36b00]',
  Rejected: 'bg-[#fff0f1] text-[#ea5263]',
}

const skillCls: Record<SkillLevel, string> = {
  Expert: 'bg-[#edf4ff] text-[#2868e8]',
  Advanced: 'bg-[#edf4ff] text-[#2868e8]',
  Intermediate: 'bg-[#f1f4f8] text-[#71809a]',
  Beginner: 'bg-[#f1f4f8] text-[#71809a]',
}

const LEAVE_PREVIEW_COUNT = 4

function BackToPeople() {
  return (
    <Link href="/people" className={secondaryBtn}>
      <ArrowLeft className="size-3.5" />
      Back to People
    </Link>
  )
}

function ProfileSkeleton() {
  return (
    <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7" aria-busy="true" aria-live="polite">
      <span className="sr-only">Loading employee profile</span>
      <div className="h-8 w-32 animate-pulse rounded-md bg-[#e8edf4]" />
      <div className="mt-4 h-24 animate-pulse rounded-xl bg-[#eef2f8]" />
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-20 animate-pulse rounded-xl bg-[#eef2f8]" />)}
      </div>
      <div className="mt-4 h-56 animate-pulse rounded-xl bg-[#eef2f8]" />
    </div>
  )
}

function Message({ title, body, onRetry }: { title: string; body: string; onRetry?: () => void }) {
  return (
    <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
      <BackToPeople />
      <div className={cn(cardCls, 'mt-4 flex flex-col items-center gap-2 py-14 text-center')}>
        <UserX className="size-5 text-[#a7b1c1]" />
        <h1 className="text-[13px] font-medium text-[#102a55]">{title}</h1>
        <p className="text-[11px] text-[#71809a]">{body}</p>
        <div className="mt-2 flex gap-2">
          {onRetry && <button className={primaryBtn} onClick={onRetry}>Try again</button>}
          <Link href="/people" className={onRetry ? secondaryBtn : primaryBtn}>Go to People</Link>
        </div>
      </div>
    </div>
  )
}

function InfoRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-[#e8edf4] py-2.5 first:border-t-0 first:pt-0 last:pb-0">
      <dt className="text-[10px] text-[#71809a]">{label}</dt>
      <dd className="text-right text-[10px] font-medium text-[#102a55]">{value}</dd>
    </div>
  )
}

function EmployeeProfileScreen() {
  const params = useParams<{ id: string | string[] }>()
  const router = useRouter()
  const rawId = params?.id
  const id = Array.isArray(rawId) ? rawId[0] : rawId

  const [state, setState] = useState<LoadState>({ kind: 'loading' })
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [editing, setEditing] = useState(false)
  const [addingSkill, setAddingSkill] = useState(false)
  const [saving, setSaving] = useState(false)
  const [toast, setToast] = useState<string | null>(null)
  const closeToast = useCallback(() => setToast(null), [])

  useEffect(() => {
    if (!id) return
    let cancelled = false
    fetchEmployee(decodeURIComponent(id))
      .then((employee) => {
        if (cancelled) return
        setLoadedId(id)
        setEditing(false)
        setAddingSkill(false)
        setState(employee ? { kind: 'ready', employee } : { kind: 'not-found' })
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedId(id)
          setState({ kind: 'error' })
        }
      })
    return () => {
      cancelled = true
    }
  }, [id, reloadKey])

  async function persist(employee: Employee, patch: EmployeePatch, successMessage: string): Promise<boolean> {
    setSaving(true)
    try {
      const { employee: updated, capacityOverloads } = await saveEmployee(employee, patch)
      setState({ kind: 'ready', employee: updated })
      const overloadNotice = capacityOverloads.length > 0
        ? ` ${capacityOverloads.length} allocation week(s) are now over capacity; review Capacity Alerts.`
        : ''
      setToast(`${successMessage}${overloadNotice}`)
      return true
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not save changes. Please try again.')
      return false
    } finally {
      setSaving(false)
    }
  }

  async function deleteEmployee(employee: Employee) {
    if (!window.confirm(`Delete ${employee.name}'s profile? This is only possible when it has no linked account, allocations, hours or leave records.`)) return
    setSaving(true)
    try {
      const response = await fetch(`/api/employees/${encodeURIComponent(employee.id)}`, { method: 'DELETE' })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not delete employee.')
      router.replace('/people')
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not delete employee.')
    } finally {
      setSaving(false)
    }
  }

  if (state.kind === 'loading' || loadedId !== id) {
    return <AppShell active="People"><ProfileSkeleton /></AppShell>
  }
  if (state.kind === 'not-found') {
    return (
      <AppShell active="People">
        <Message title="Employee not found" body="This employee does not exist or may have been removed." />
      </AppShell>
    )
  }

  if (state.kind === 'error') {
    return (
      <AppShell active="People">
        <Message title="Could not load profile" body="Something went wrong while loading this employee." onRetry={() => setReloadKey((k) => k + 1)} />
      </AppShell>
    )
  }

  const e = state.employee
  const currentCapacity = e.capacityByWeek[0]?.effectiveCapacity ?? e.weeklyCapacity
  const allocated = e.capacityByWeek[0]?.bookedHours ?? 0
  const available = e.capacityByWeek[0]?.availableHours ?? Math.max(0, currentCapacity - allocated)
  const pct = utilisationPct(allocated, currentCapacity)
  const tone = utilisationTone(pct)
  const overBy = allocated - currentCapacity

  const overview = [
    { label: 'Effective capacity', value: `${currentCapacity}h`, hint: `${e.weeklyCapacity}h base, after approved leave and holidays` },
    { label: 'Allocated hours', value: `${allocated}h`, hint: `${e.allocations.length} project allocation${e.allocations.length === 1 ? '' : 's'}` },
    { label: 'Available hours', value: `${available}h`, hint: overBy > 0 ? `${overBy}h over capacity` : 'Free this week' },
  ]

  const leaveSorted = [...e.leave].sort((a, b) => b.from.localeCompare(a.from))
  const leaveShown = leaveSorted.slice(0, LEAVE_PREVIEW_COUNT)

  return (
    <AppShell active="People">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <BackToPeople />
          <nav aria-label="Breadcrumb" className="flex items-center gap-1 text-[10px] text-[#71809a]">
            <Link href="/people" className="hover:text-[#2868e8] hover:underline">People</Link>
            <ChevronRight className="size-3" />
            <span className="text-[#3b4f70]">{e.name}</span>
          </nav>
        </div>

        {/* 1. Profile header */}
        <section className={cn(cardCls, 'mt-4 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between')} aria-label="Profile header">
          <div className="flex items-center gap-4">
            <span aria-hidden="true" className="grid size-14 shrink-0 place-items-center rounded-full bg-[#edf4ff] text-[15px] font-bold text-[#2868e8]">
              {initialsOf(e.name)}
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">{e.name}</h1>
                {e.status && (
                  <span className={cn('rounded-full px-2 py-1 text-[8px] font-semibold', employmentCls[e.status])}>{e.status}</span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-[#71809a]">{e.role} · {e.department} · {e.team} team{e.location !== 'Not recorded' ? ` · ${e.location}` : ''}</p>
              <p className="mt-0.5 text-[10px] text-[#8290a5]">Employee ID {e.employeeId}</p>
            </div>
          </div>
          <div className="flex gap-2">
            {e.canDelete && <button className={secondaryBtn} disabled={saving} onClick={() => void deleteEmployee(e)}>Delete profile</button>}
            {e.canManage && <button className={primaryBtn} onClick={() => setEditing(true)}><Pencil className="size-3.5" />Edit Profile</button>}
          </div>
        </section>

        {/* 2. Overview cards */}
        <section className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4" aria-label="Capacity overview">
          {overview.map((c) => (
            <div key={c.label} className={cardCls}>
              <p className="text-[9px] font-bold uppercase tracking-[.08em] text-[#71809a]">{c.label}</p>
              <p className="mt-2 text-[22px] font-medium tracking-[-.03em] text-[#102a55]">{c.value}</p>
              <p className="mt-0.5 text-[10px] text-[#71809a]">{c.hint}</p>
            </div>
          ))}
          <div className={cardCls}>
            <p className="text-[9px] font-bold uppercase tracking-[.08em] text-[#71809a]">Utilisation</p>
            <p className={cn('mt-2 text-[22px] font-medium tracking-[-.03em]', tone === 'red' ? 'text-[#ea5263]' : tone === 'amber' ? 'text-[#b36b00]' : 'text-[#0e8a60]')}>{pct}%</p>
            <span className={cn('mt-1 inline-block rounded-full px-2 py-1 text-[8px] font-semibold', tonePill[tone])}>
              {tone === 'red' ? 'Over capacity' : tone === 'amber' ? 'Near capacity' : 'Healthy'}
            </span>
          </div>
        </section>

        <div className="mt-4 grid gap-4 lg:grid-cols-2">
          {/* 3. Employee information */}
          <section className={cardCls} aria-labelledby="info-heading">
            <h2 id="info-heading" className="text-[12px] font-medium text-[#102a55]">Employee information</h2>
            <dl className="mt-4">
              <InfoRow label="Email" value={e.email} />
              <InfoRow label="Role" value={e.role} />
              <InfoRow label="Department" value={e.department} />
              {e.status && <InfoRow label="Status" value={e.status} />}
              <InfoRow label="Weekly working capacity" value={`${e.weeklyCapacity} hours`} />
              {e.performanceRating !== null && (
                <InfoRow label="Performance rating" value={`${e.performanceRating.toFixed(1)}/5`} />
              )}
              {e.costRate !== null && <InfoRow label="Cost rate" value={formatCostRate(e.costRate)} />}
            </dl>
          </section>

          {/* 4. Skills & expertise */}
          <section className={cardCls} aria-labelledby="skills-heading">
            <div className="flex items-center justify-between gap-2">
              <h2 id="skills-heading" className="text-[12px] font-medium text-[#102a55]">Skills &amp; expertise</h2>
              {e.canManage && (
                <button className={secondaryBtn} onClick={() => setAddingSkill(true)}>
                  <Plus className="size-3.5" />
                  Add Skill
                </button>
              )}
            </div>
            {e.skills.length === 0 ? (
              <p className="mt-4 text-[10px] text-[#71809a]">No skills added yet.</p>
            ) : (
              <ul className="mt-4 flex flex-wrap gap-2">
                {e.skills.map((s) => (
                  <li key={s.name} className="flex items-center gap-2 rounded-lg border border-[#e8edf4] px-3 py-2">
                    <span className="text-[10px] font-semibold text-[#102a55]">{s.name}</span>
                    <span className={cn('rounded-full px-2 py-0.5 text-[8px] font-semibold', skillCls[s.level])}>{s.level}</span>
                    {(s.yearsExperience ?? 0) > 0 && (
                      <span className="text-[8px] text-[#71809a]">{s.yearsExperience} yrs</span>
                    )}
                    {(s.projectsDone ?? 0) > 0 && (
                      <span className="text-[8px] text-[#71809a]">{s.projectsDone} projects</span>
                    )}
                    {s.certified && (
                      <span className="rounded-full bg-[#e7f7f1] px-2 py-0.5 text-[8px] font-semibold text-[#0e8a60]">Certified</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        {/* 5. Project allocations */}
        <section className={cn(cardCls, 'mt-4 p-0')} aria-labelledby="alloc-heading">
          <div className="p-4 pb-3">
            <h2 id="alloc-heading" className="text-[12px] font-medium text-[#102a55]">Project allocations</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead className="bg-[#f7f9fc]">
                <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
                  <th className="px-4 py-2.5">Project</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5">Week</th>
                  <th className="px-4 py-2.5">Allocated hours</th>
                  <th className="px-4 py-2.5">Allocation %</th>
                </tr>
              </thead>
              <tbody>
                {e.allocations.map((a) => (
                  <tr key={a.id} className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70]">
                    <td className="px-4 py-3 font-semibold text-[#102a55]">{a.project}</td>
                    <td className="px-4 py-3">
                      <span className={cn('rounded-full px-2 py-1 text-[8px] font-semibold', allocationCls[a.status])}>{a.status}</span>
                    </td>
                    <td className="px-4 py-3">{formatRange(a.start, a.end)}</td>
                    <td className="px-4 py-3">{a.hoursPerWeek}h/week</td>
                    <td className="px-4 py-3 font-medium text-[#102a55]">
                      {(() => {
                        const capacity = e.capacityByWeek.find((week) => week.weekStart === a.start)?.effectiveCapacity ?? e.weeklyCapacity
                        const utilisation = utilisationPct(a.hoursPerWeek, capacity)
                        return utilisation === null ? 'No capacity' : `${utilisation.toFixed(1)}%`
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {e.allocations.length === 0 && (
              <p className="border-t border-[#e8edf4] px-4 py-8 text-center text-[10px] text-[#71809a]">No project allocations.</p>
            )}
          </div>
        </section>

        {/* 6. 12-week utilisation */}
        <UtilizationSection
          capacity={e.weeklyCapacity}
          capacityByWeek={e.capacityByWeek.map((week) => week.effectiveCapacity)}
          bookedHours={e.bookedHours}
        />

        {/* 7. Leave history */}
        <section className={cn(cardCls, 'mt-4 p-0')} aria-labelledby="leave-heading">
          <div className="flex items-center justify-between gap-2 p-4 pb-3">
            <h2 id="leave-heading" className="text-[12px] font-medium text-[#102a55]">Leave history</h2>
            <Link href="/leave" className="inline-flex items-center gap-1 text-[10px] font-medium text-[#2868e8] hover:underline">
              View All Leaves
              <ChevronRight className="size-3" />
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-left">
              <thead className="bg-[#f7f9fc]">
                <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
                  <th className="px-4 py-2.5">Dates</th>
                  <th className="px-4 py-2.5">Type</th>
                  <th className="px-4 py-2.5">Working days</th>
                  <th className="px-4 py-2.5">Approval status</th>
                </tr>
              </thead>
              <tbody>
                {leaveShown.map((l) => (
                  <tr key={l.id} className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70]">
                    <td className="px-4 py-3 font-semibold text-[#102a55]">{formatRange(l.from, l.to)}</td>
                    <td className="px-4 py-3">{l.type}</td>
                    <td className="px-4 py-3">{formatDays(leaveDays(l))}</td>
                    <td className="px-4 py-3">
                      <span className={cn('rounded-full px-2 py-1 text-[8px] font-semibold', leaveCls[l.status])}>{l.status}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {leaveShown.length === 0 && (
              <p className="border-t border-[#e8edf4] px-4 py-8 text-center text-[10px] text-[#71809a]">No leave recorded.</p>
            )}
          </div>
        </section>
      </div>

      {editing && (
        <EditProfileModal
          employee={e}
          saving={saving}
          onClose={() => !saving && setEditing(false)}
          onSave={async (patch) => {
            if (await persist(e, patch, 'Profile updated')) setEditing(false)
          }}
        />
      )}
      {addingSkill && (
        <AddSkillModal
          existing={e.skills}
          saving={saving}
          onClose={() => !saving && setAddingSkill(false)}
          onSave={async (skill: Skill) => {
            if (await persist(e, { skills: [...e.skills, skill] }, `${skill.name} added`)) setAddingSkill(false)
          }}
        />
      )}
      <Toast message={toast} onClose={closeToast} />
    </AppShell>
  )
}

export default function EmployeeProfilePage() {
  return (
    <Suspense fallback={<AppShell active="People"><ProfileSkeleton /></AppShell>}>
      <EmployeeProfileScreen />
    </Suspense>
  )
}