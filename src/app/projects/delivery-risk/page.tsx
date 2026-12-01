'use client'

import { useEffect, useMemo, useState } from 'react'
import { AppShell } from '@/components/app-shell'
import { ProjectHeader, StatusBadge } from '@/components/project-tabs'
import { cardCls } from '@/components/modal'
import { fetchCapacityAlerts, mondayISO, type CapacityAlert } from '@/lib/capacity-alerts'

type Project = {
  id: number
  name: string
  end_date: string | null
  budget: string | number | null
  status: string
}

type PlanActual = {
  project_id: number
  project_name: string
  week_start: string
  planned_hours: string | number
  actual_hours: string | number
}

function dateLabel(value: string | null) {
  return value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Not set'
}

export default function DeliveryRiskPage() {
  const [projects, setProjects] = useState<Project[]>([])
  const [planActual, setPlanActual] = useState<PlanActual[]>([])
  const [alerts, setAlerts] = useState<CapacityAlert[]>([])
  const [projectId, setProjectId] = useState('')
  const [thisWeek, setThisWeek] = useState('')
  const [today, setToday] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const [projectResponse, planResponse, capacityData] = await Promise.all([
          fetch('/api/projects'),
          fetch('/api/plan-actual'),
          fetchCapacityAlerts(),
        ])
        const [projectBody, planBody] = await Promise.all([projectResponse.json(), planResponse.json()])
        if (!projectResponse.ok || !projectBody.success) throw new Error(projectBody.message || 'Could not load projects.')
        if (!planResponse.ok || !planBody.success) throw new Error(planBody.message || 'Could not load weekly plan and actual data.')
        if (active) {
          const now = new Date()
          setThisWeek(mondayISO(now))
          setToday(now.toISOString().slice(0, 10))
          setProjects(projectBody.projects)
          setPlanActual(planBody.weeks)
          setAlerts(capacityData.alerts)
          const queryProjectId = new URLSearchParams(window.location.search).get('project_id')
          setProjectId(queryProjectId && projectBody.projects.some((item: Project) => String(item.id) === queryProjectId) ? queryProjectId : String(projectBody.projects[0]?.id ?? ''))
        }
      } catch (loadError) {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load delivery indicators.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => { active = false }
  }, [])

  const project = useMemo(() => projects.find((item) => String(item.id) === projectId) ?? null, [projects, projectId])
  const currentActual = useMemo(
    () => planActual.find((item) => item.project_id === Number(projectId) && item.week_start.slice(0, 10) === thisWeek),
    [planActual, projectId, thisWeek],
  )
  const projectAlerts = useMemo(
    () => alerts.filter((alert) => alert.projects.some((item) => item.id === Number(projectId))),
    [alerts, projectId],
  )
  const criticalCount = projectAlerts.filter((alert) => alert.severity === 'Critical' || alert.severity === 'High').length
  const overdue = Boolean(project?.end_date && project.end_date.slice(0, 10) < today && project.status !== 'completed')
  const planHours = Number(currentActual?.planned_hours ?? 0)
  const actualHours = Number(currentActual?.actual_hours ?? 0)
  const actualAbovePlan = actualHours > planHours

  return (
    <AppShell active="Projects">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <ProjectHeader
          title="Delivery indicators"
          subtitle="Evidence-based indicators from project dates, capacity alerts, and approved weekly hours."
          activeTab="Delivery risk"
          projectName={project?.name ?? 'Projects'}
          projectHref={project ? `/projects/overview?project_id=${project.id}` : '/projects'}
        />
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}
        <label className="mt-4 block max-w-[360px] text-[9px] font-semibold text-[#102a55]">Project
          <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] bg-white px-2 text-[10px]">{projects.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select>
        </label>
        {project && <>
          <div className="mt-5 grid gap-3 md:grid-cols-3">
            <section className={cardCls}>
              <h2 className="text-[12px] font-medium text-[#102a55]">Project schedule</h2>
              <div className="mt-3"><StatusBadge status={overdue ? 'risk' : project.status === 'completed' ? 'healthy' : 'planned'}>{overdue ? 'Past recorded end date' : project.status === 'completed' ? 'Completed' : 'No schedule alert'}</StatusBadge></div>
              <p className="mt-3 text-[10px] text-[#3b4f70]">Recorded end date: <strong className="text-[#102a55]">{dateLabel(project.end_date)}</strong></p>
              <p className="mt-2 text-[9px] text-[#71809a]">A date check only; no forecast is inferred because milestone baselines are not stored.</p>
            </section>
            <section className={cardCls}>
              <h2 className="text-[12px] font-medium text-[#102a55]">Team capacity</h2>
              <div className="mt-3"><StatusBadge status={criticalCount ? 'risk' : projectAlerts.length ? 'watch' : 'healthy'}>{projectAlerts.length ? `${projectAlerts.length} alert${projectAlerts.length === 1 ? '' : 's'} in the next 12 weeks` : 'No capacity alerts'}</StatusBadge></div>
              <p className="mt-3 text-[10px] text-[#3b4f70]">{criticalCount} high or critical alert-week{criticalCount === 1 ? '' : 's'} are associated with this project.</p>
              <p className="mt-2 text-[9px] text-[#71809a]">Alerts use tenant capacity, approved leave, holidays, and the configured overload rules.</p>
            </section>
            <section className={cardCls}>
              <h2 className="text-[12px] font-medium text-[#102a55]">This week’s effort</h2>
              <p className="mt-3 text-[18px] font-semibold text-[#102a55]">{actualHours}h <span className="text-[10px] font-normal text-[#71809a]">approved actual</span></p>
              <p className="mt-1 text-[10px] text-[#3b4f70]">{planHours}h planned allocation · week of {dateLabel(thisWeek)}</p>
              <div className="mt-3"><StatusBadge status={actualAbovePlan ? 'watch' : 'planned'}>{actualAbovePlan ? 'Actual exceeds plan' : 'No recorded variance'}</StatusBadge></div>
            </section>
          </div>
          <section className={`${cardCls} mt-3`}>
            <h2 className="text-[12px] font-medium text-[#102a55]">What this view can and cannot assess</h2>
            <div className="mt-3 grid gap-4 text-[10px] leading-relaxed text-[#3b4f70] md:grid-cols-2">
              <p><strong className="text-[#102a55]">Available:</strong> project end-date checks, future team-capacity alerts, and current-week planned versus approved actual hours.</p>
              <p><strong className="text-[#102a55]">Not available:</strong> budget overrun forecasts, scope-change risk, milestone slippage, and delivery confidence. The database does not currently store the baselines or cost rates required to calculate these reliably.</p>
            </div>
          </section>
        </>}
        {!loading && !project && !error && <div className={`${cardCls} mt-5 text-center text-[10px] text-[#71809a]`}>No projects are available in this workspace.</div>}
        {loading && <p className="py-8 text-center text-[10px] text-[#71809a]">Loading delivery indicators…</p>}
      </div>
    </AppShell>
  )
}
