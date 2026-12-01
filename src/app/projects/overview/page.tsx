'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { AppShell } from '@/components/app-shell'
import { ProjectHeader, StatusBadge, type Status } from '@/components/project-tabs'
import { cardCls } from '@/components/modal'
import { cn } from '@/lib/utils'

type Project = {
  id: number
  name: string
  start_date: string | null
  end_date: string | null
  budget: string | number | null
  status: string
  allocated_hours: string | number
  people_count: number
}

function statusTone(status: string): Status {
  if (status === 'active') return 'healthy'
  if (status === 'on-hold') return 'watch'
  if (status === 'completed') return 'planned'
  return 'planned'
}

function dateLabel(value: string | null) {
  return value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Not set'
}

export default function OverviewPage() {
  const [projects, setProjects] = useState<Project[]>([])
  const [projectId, setProjectId] = useState('')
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
        if (active) {
          setProjects(items)
          setProjectId(String(items[0]?.id ?? ''))
        }
      })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load project overview.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const project = useMemo(() => projects.find((item) => String(item.id) === projectId) ?? null, [projects, projectId])

  return (
    <AppShell active="Projects">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <ProjectHeader
          title={project?.name ?? 'Project overview'}
          subtitle="Project details and team commitments from the current workspace database."
          activeTab="Overview"
          projectName={project?.name ?? 'Projects'}
          projectHref={project ? `/projects/overview?project_id=${project.id}` : '/projects'}
          action={<Link href="/projects/delivery-risk" className="inline-flex h-8 items-center rounded-md bg-[#2868e8] px-3.5 text-[10px] font-semibold text-white">Review delivery indicators</Link>}
        />
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}
        <label className="mt-4 block max-w-[360px] text-[9px] font-semibold text-[#102a55]">Project
          <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] bg-white px-2 text-[10px]">{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        </label>
        {project && <>
          <div className="mt-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className={cardCls}><p className="text-[10px] text-[#3b4f70]">Status</p><div className="mt-2"><StatusBadge status={statusTone(project.status)}>{project.status.replace('-', ' ')}</StatusBadge></div><p className="mt-1 text-[9px] text-[#71809a]">From the current project record</p></div>
            <div className={cardCls}><p className="text-[10px] text-[#3b4f70]">Approved budget</p><p className="mt-2 text-[18px] font-semibold text-[#102a55]">{project.budget === null ? 'Not set' : new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(Number(project.budget))}</p><p className="mt-1 text-[9px] text-[#71809a]">Baseline recorded in project</p></div>
            <div className={cardCls}><p className="text-[10px] text-[#3b4f70]">Allocated hours</p><p className="mt-2 text-[18px] font-semibold text-[#102a55]">{Number(project.allocated_hours)}h</p><p className="mt-1 text-[9px] text-[#71809a]">{project.people_count} people assigned in allocations</p></div>
            <div className={cardCls}><p className="text-[10px] text-[#3b4f70]">Delivery window</p><p className="mt-2 text-[12px] font-semibold text-[#102a55]">{dateLabel(project.start_date)} – {dateLabel(project.end_date)}</p><p className="mt-1 text-[9px] text-[#71809a]">Dates recorded on the project</p></div>
          </div>
          <div className="mt-3 grid gap-3 md:grid-cols-2">
            <section className={cardCls}>
              <h2 className="text-[12px] font-medium text-[#102a55]">Portfolio modules</h2>
              <ul className="mt-3 divide-y divide-[#e8edf4]">
                {[['Plan vs actual', '/projects/cost'], ['Team assignments', `/projects/team-allocation?project_id=${project.id}`], ['Capacity planner', '/planner'], ['Weekly report', '/projects/weekly-status']].map(([label, href]) => <li key={label}><Link href={href} className="flex items-center justify-between py-3 text-[10px] text-[#3b4f70] hover:text-[#2868e8]">{label}<span aria-hidden>→</span></Link></li>)}
              </ul>
            </section>
            <section className={cardCls}>
              <h2 className="text-[12px] font-medium text-[#102a55]">Delivery data coverage</h2>
              <p className="mt-3 text-[10px] leading-relaxed text-[#3b4f70]">Milestone dates, scope baselines, and historical project activity are not stored in the current project schema. No delivery percentage or change history is inferred from sample data.</p>
              <p className="mt-3 rounded-md bg-[#f7f9fc] p-2 text-[9px] text-[#71809a]">Use recorded project dates, allocations, approved weekly hours, and budget decisions for reporting.</p>
            </section>
          </div>
        </>}
        {!loading && !project && !error && <div className={cn(cardCls, 'mt-5 text-center text-[10px] text-[#71809a]')}>No projects are available in this workspace.</div>}
        {loading && <p className="py-8 text-center text-[10px] text-[#71809a]">Loading project data…</p>}
      </div>
    </AppShell>
  )
}
