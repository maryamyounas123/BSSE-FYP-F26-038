'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { ProjectHeader, StatusBadge } from '@/components/project-tabs'
import { cardCls } from '@/components/modal'
import { cn } from '@/lib/utils'

type Project = { id: number; name: string }
type Assignment = {
  requirement_id: number
  project_id: number
  project_name: string
  delivery_start: string | null
  delivery_end: string | null
  employee_id: number
  employee_name: string
  employee_role: string | null
  weekly_capacity: number
}
type Allocation = {
  employee_id: number
  employee_name: string
  employee_role?: string | null
  project_id: number
  allocation_hours: number | string
  week_start: string
  effective_capacity: number | string
  available_hours: number | string
}

type UnifiedMemberRow = {
  key: string
  employee_id: number
  employee_name: string
  employee_role: string | null
  weekly_capacity: number
  projectHours: number
  over: boolean
  sourceLabel: string
}

function TeamAllocation() {
  const searchParams = useSearchParams()
  const router = useRouter()
  const initialProject = searchParams.get('project_id') ?? ''
  const [projects, setProjects] = useState<Project[]>([])
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [allocations, setAllocations] = useState<Allocation[]>([])
  const [projectId, setProjectId] = useState(initialProject)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/projects')
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load projects.')
        return body.projects as Project[]
      })
      .then((items) => {
        if (!active) return
        setProjects(items)
        if (!initialProject && items.length) setProjectId(String(items[0].id))
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load projects.')
      })
    return () => { active = false }
  }, [initialProject])

  useEffect(() => {
    let active = true
    const suffix = projectId ? `?project_id=${encodeURIComponent(projectId)}` : ''
    Promise.all([
      fetch(`/api/team-recommendations/assign${suffix}`).then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load team assignments.')
        return body.assignments as Assignment[]
      }),
      fetch(projectId ? `/api/projects/${encodeURIComponent(projectId)}/allocations` : '/api/allocations').then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load weekly allocations.')
        return body.allocations as Allocation[]
      }),
    ])
      .then(([assigned, booked]) => {
        if (active) {
          setAssignments(assigned)
          setAllocations(booked)
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load allocation data.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [projectId])

  const projectAllocations = useMemo(
    () => allocations.filter((allocation) => !projectId || String(allocation.project_id) === projectId),
    [allocations, projectId],
  )

  const unifiedMembers = useMemo<UnifiedMemberRow[]>(() => {
    const map = new Map<number, UnifiedMemberRow>()

    for (const person of assignments) {
      const personBookings = projectAllocations.filter(
        (allocation) => allocation.employee_id === person.employee_id,
      )
      const projectHours = personBookings.reduce(
        (sum, allocation) => sum + Number(allocation.allocation_hours),
        0,
      )
      const over = personBookings.some((allocation) => Number(allocation.available_hours) <= 0)
      map.set(person.employee_id, {
        key: `req-${person.requirement_id}-${person.employee_id}`,
        employee_id: person.employee_id,
        employee_name: person.employee_name,
        employee_role: person.employee_role,
        weekly_capacity: Number(person.weekly_capacity ?? 40),
        projectHours: Number(projectHours.toFixed(1)),
        over,
        sourceLabel: `Delivery ${person.delivery_start ?? '—'} to ${person.delivery_end ?? '—'}`,
      })
    }

    for (const alloc of projectAllocations) {
      const existing = map.get(alloc.employee_id)
      const hrs = Number(alloc.allocation_hours ?? 0)
      const isOver = Number(alloc.available_hours ?? 0) <= 0
      if (existing) {
        if (!assignments.some((a) => a.employee_id === alloc.employee_id)) {
          existing.projectHours = Number((existing.projectHours + hrs).toFixed(1))
          existing.over = existing.over || isOver
        }
      } else {
        map.set(alloc.employee_id, {
          key: `alloc-${alloc.employee_id}`,
          employee_id: alloc.employee_id,
          employee_name: alloc.employee_name,
          employee_role: alloc.employee_role ?? null,
          weekly_capacity: Number(alloc.effective_capacity ?? 40),
          projectHours: Number(hrs.toFixed(1)),
          over: isOver,
          sourceLabel: 'Assigned via capacity planner allocations',
        })
      }
    }

    return Array.from(map.values()).sort((a, b) => b.projectHours - a.projectHours)
  }, [assignments, projectAllocations])

  const selectedProject = projects.find((project) => String(project.id) === projectId)

  return (
    <AppShell active="Projects">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <ProjectHeader
          title="Team & allocation"
          subtitle="Persisted team assignments and recorded capacity bookings for the selected project."
          activeTab="Team & allocation"
          projectName={selectedProject?.name ?? 'Projects'}
          projectHref={selectedProject ? `/projects/overview?project_id=${selectedProject.id}` : '/projects'}
          action={
            <Link
              href="/team-recommendation"
              className="inline-flex h-8 items-center rounded-md bg-[#2868e8] px-3.5 text-[10px] font-semibold text-white"
            >
              Recommend team
            </Link>
          }
        />
        {error && (
          <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">
            {error}
          </p>
        )}
        <label className="mt-4 block max-w-[360px] text-[9px] font-semibold text-[#102a55]">
          Project
          <select
            value={projectId}
            onChange={(event) => {
              setProjectId(event.target.value)
              router.replace(
                event.target.value
                  ? `/projects/team-allocation?project_id=${event.target.value}`
                  : '/projects/team-allocation',
                { scroll: false },
              )
            }}
            className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] bg-white px-2 text-[10px]"
          >
            {projects.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
          </select>
        </label>

        <section className={cn(cardCls, 'mt-4 p-0')}>
          <div className="flex items-center justify-between gap-3 p-4">
            <div>
              <h2 className="text-[12px] font-medium text-[#102a55]">
                {unifiedMembers.length} assigned team member{unifiedMembers.length === 1 ? '' : 's'}
              </h2>
              <p className="mt-0.5 text-[9px] text-[#71809a]">
                Combined view of persisted team recommendations and weekly planner allocations.
              </p>
            </div>
            <Link href="/planner" className="text-[9px] font-medium text-[#2868e8] hover:underline">
              Edit capacity bookings
            </Link>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left">
              <thead className="border-y border-[#e8edf4] bg-[#f7f9fc]">
                <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#8290a5]">
                  <th className="px-4 py-2.5">Person</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Weekly capacity</th>
                  <th className="px-4 py-2.5">Current project hours</th>
                  <th className="px-4 py-2.5">Availability</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e8edf4]">
                {unifiedMembers.map((person) => (
                  <tr key={person.key} className="text-[10px] hover:bg-[#f5f7fb]">
                    <td className="px-4 py-3 font-medium text-[#102a55]">
                      <Link href={`/people/${person.employee_id}`} className="hover:text-[#2868e8]">
                        {person.employee_name}
                      </Link>
                      <span className="mt-0.5 block text-[8px] text-[#71809a]">
                        {person.sourceLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[#3b4f70]">{person.employee_role || '—'}</td>
                    <td className="px-4 py-3 text-[#3b4f70]">{person.weekly_capacity}h</td>
                    <td className="px-4 py-3 text-[#3b4f70]">{person.projectHours}h booked</td>
                    <td className="px-4 py-3">
                      <StatusBadge status={person.over ? 'risk' : 'healthy'}>
                        {person.over ? 'At capacity' : 'Available'}
                      </StatusBadge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!loading && unifiedMembers.length === 0 && (
            <p className="px-4 py-8 text-center text-[10px] text-[#71809a]">
              No team has been assigned to this project yet.
            </p>
          )}
          {loading && (
            <p className="px-4 py-8 text-center text-[10px] text-[#71809a]">
              Loading assignments…
            </p>
          )}
        </section>

        <section className={cn(cardCls, 'mt-3')}>
          <h2 className="text-[11px] font-medium text-[#102a55]">Capacity booking snapshot</h2>
          <p className="mt-1 text-[9px] text-[#71809a]">
            Total weekly allocation entries recorded against this project across the planning horizon.
          </p>
          <p className="mt-3 text-[10px] text-[#3b4f70]">
            {projectAllocations.length} allocation records currently loaded.
          </p>
          {assignments.length === 0 && (
            <Link
              href="/team-recommendation"
              className="mt-3 inline-block text-[9px] font-medium text-[#2868e8] hover:underline"
            >
              Create team requirements and recommendations
            </Link>
          )}
        </section>
      </div>
    </AppShell>
  )
}

export default function Page() {
  return <Suspense fallback={null}><TeamAllocation /></Suspense>
}