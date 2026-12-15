
'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ChevronRight,
  FolderKanban,
  HelpCircle,
  ShieldAlert,
  TrendingUp,
  Users,
} from 'lucide-react'
import { AppShell } from '@/components/app-shell'

type HealthStatus = 'green' | 'amber' | 'red' | 'unknown'

type ProjectHealth = {
  status: HealthStatus
  compositeScore: number | null
  capacityScore: number | null
  costScore: number | null
  riskScore: number | null
  costVariancePct: number | null
  reasons: string[]
}

type DashboardProject = {
  id: number
  name: string
  status: string
  start_date: string | null
  end_date: string | null
  budget: string | number | null
  allocated_hours: string | number
  committed_cost: number | null
  actual_cost: number | null
  health?: ProjectHealth | null
}

type TrendPoint = {
  date: string
  green: number
  amber: number
  red: number
  unknown: number
  avg_score: number | null
}

type DashboardSummary = {
  project_count: number
  active_projects: number
  planning_projects: number
  on_hold_projects: number
  completed_projects: number
  planned_budget: number | null
  committed_cost: number | null
  actual_cost: number | null
  cost_variance_pct: number | null
  avg_risk_score: number | null
  people_count: number
  weekly_capacity: number
  available_capacity: number
  allocated_hours: number
  utilization: number
  overloaded_people: number
}

type DashboardData = {
  projects: DashboardProject[]
  healthCounts: {
    green: number
    amber: number
    red: number
    unknown: number
  }
  trend: TrendPoint[]
  summary: DashboardSummary
  view?: {
    manager: boolean
    budget: boolean
  }
}

function money(value: number | null) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'

  return new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    maximumFractionDigits: 0,
  }).format(value)
}

function day(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function healthBadgeStyle(status: HealthStatus) {
  if (status === 'red') {
    return 'bg-[#fff1f3] text-[#d63649] border border-[#f8c7ce]'
  }

  if (status === 'amber') {
    return 'bg-[#fff7e8] text-[#c77d0a] border border-[#f5dca8]'
  }

  if (status === 'unknown') {
    return 'bg-[#f1f3f6] text-[#657187] border border-[#dce1e8]'
  }

  return 'bg-[#e8fbf2] text-[#0e9366] border border-[#bdecd8]'
}

function healthLabel(status: HealthStatus) {
  if (status === 'red') return 'Red · Critical'
  if (status === 'amber') return 'Amber · Watch'
  if (status === 'unknown') return 'Unknown'
  return 'Green · Healthy'
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [managerView, setManagerView] = useState<boolean | null>(null)
  const [budgetView, setBudgetView] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  // Guard: only POST one snapshot per component mount, regardless of React strict-mode double-invoke.
  const snapshotFired = useRef(false)

  useEffect(() => {
    let cancelled = false

    async function loadDashboard() {
      setLoading(true)
      setError(null)

      try {
        const [dashboardResponse, permissionResponse] = await Promise.all([
          fetch('/api/dashboard', { cache: 'no-store' }),
          fetch('/api/me/permissions', { cache: 'no-store' }).catch(() => null),
        ])

        const dashboardBody = await dashboardResponse.json()

        if (!dashboardResponse.ok || !dashboardBody.success) {
          throw new Error(
            dashboardBody.message || dashboardBody.error || 'Could not load portfolio overview.',
          )
        }

        let granted: string[] | null = null

        if (permissionResponse?.ok) {
          try {
            const permissionBody = await permissionResponse.json()

            if (
              permissionBody.success &&
              Array.isArray(permissionBody.permissions)
            ) {
              granted = permissionBody.permissions as string[]
            }
          } catch {
            granted = null
          }
        }

        const managerFromDashboard =
          dashboardBody.summary?.planned_budget !== null &&
          dashboardBody.summary?.planned_budget !== undefined

        const managerFromPermissions =
          granted === null
            ? managerFromDashboard
            : ['projects.manage', 'people.manage', 'budget.view'].some((p) =>
                granted.includes(p),
              )

        const manager =
          typeof dashboardBody.view?.manager === 'boolean'
            ? dashboardBody.view.manager
            : managerFromPermissions

        const canViewBudget =
          typeof dashboardBody.view?.budget === 'boolean'
            ? dashboardBody.view.budget
            : granted?.includes('budget.view') ?? managerFromDashboard

        if (!cancelled) {
          setData(dashboardBody as DashboardData)
          setManagerView(manager)
          setBudgetView(canViewBudget)

          // Persist a health snapshot when a budget-enabled manager views the dashboard.
          // This seeds the trend chart on first visit without blocking the page load.
          // The ref guard prevents duplicate POSTs on React strict-mode double-invoke or re-renders.
          if (canViewBudget && !snapshotFired.current) {
            snapshotFired.current = true
            void fetch('/api/dashboard', {
              method: 'POST',
              cache: 'no-store',
            }).catch(() => {
              // Non-blocking: snapshot failure is not surfaced to the user.
            })
          }
        }
      } catch (loadError: unknown) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Could not load portfolio overview.',
          )
          setData(null)
          setManagerView(false)
          setBudgetView(false)
        }
      } finally {
        if (!cancelled) {
          setLoading(false)
        }
      }
    }

    loadDashboard()

    return () => {
      cancelled = true
    }
  }, [])

  const summary = data?.summary
  const isManager = managerView === true

  const healthCounts = data?.healthCounts ?? {
    green: 0,
    amber: 0,
    red: 0,
    unknown: 0,
  }

  const trend = data?.trend ?? []

  const cards =
    managerView === null
      ? Array.from({ length: 4 }, (_, i) => ({
          title: `Loading ${i + 1}`,
          value: '…',
          sub: 'Fetching workspace metrics',
          tone: 'healthy' as const,
          href: '/dashboard',
        }))
      : isManager
        ? [
            {
              title: 'Portfolio health',
              value: `${healthCounts.green}G · ${healthCounts.amber}A · ${healthCounts.red}R · ${healthCounts.unknown}U`,
              sub: `${summary?.project_count ?? 0} total authorized projects`,
              tone:
                healthCounts.red > 0
                  ? ('risk' as const)
                  : healthCounts.amber > 0 || healthCounts.unknown > 0
                    ? ('watch' as const)
                    : ('healthy' as const),
              href: '/projects/overview',
            },
            ...(budgetView
              ? [
                  {
                    title: 'Cost variance',
                    value:
                      summary?.cost_variance_pct == null
                        ? '—'
                        : `${summary.cost_variance_pct > 0 ? '+' : ''}${summary.cost_variance_pct}%`,
                    sub: `Budget ${money(summary?.planned_budget ?? null)}`,
                    tone:
                      (summary?.cost_variance_pct ?? 0) > 10
                        ? ('risk' as const)
                        : (summary?.cost_variance_pct ?? 0) > 0
                          ? ('watch' as const)
                          : ('healthy' as const),
                    href: '/projects/cost',
                  },
                ]
              : [
                  {
                    title: 'Overloaded people',
                    value: `${summary?.overloaded_people ?? 0}`,
                    sub: 'People above available capacity',
                    tone:
                      (summary?.overloaded_people ?? 0) > 0
                        ? ('risk' as const)
                        : ('healthy' as const),
                    href: '/capacity/alerts',
                  },
                ]),
            {
              title: 'Avg delivery risk',
              value:
                summary?.avg_risk_score == null
                  ? '—'
                  : `${summary.avg_risk_score}%`,
              sub: 'Composite risk index across projects',
              tone:
                (summary?.avg_risk_score ?? 0) >= 50
                  ? ('risk' as const)
                  : (summary?.avg_risk_score ?? 0) >= 25
                    ? ('watch' as const)
                    : ('healthy' as const),
              href: '/projects/delivery-risk',
            },
            {
              title: 'Team utilization',
              value:
                summary?.utilization == null
                  ? '—'
                  : `${summary.utilization}%`,
              sub: `${Number((summary?.allocated_hours ?? 0).toFixed(1))}h of ${Number((summary?.available_capacity ?? 0).toFixed(1))}h available`,
              tone:
                (summary?.utilization ?? 0) > 100
                  ? ('risk' as const)
                  : ('healthy' as const),
              href: '/planner',
            },
          ]
        : [
            {
              title: 'Assigned projects',
              value: summary?.project_count ?? 0,
              sub: 'Projects with your allocations',
              tone: 'healthy' as const,
              href: '/time-entries',
            },
            {
              title: 'Weekly capacity',
              value: `${summary?.weekly_capacity ?? 0}h`,
              sub: 'Your scheduled weekly capacity',
              tone: 'healthy' as const,
              href: '/time-entries',
            },
            {
              title: 'Allocated hours',
              value: `${summary?.allocated_hours ?? 0}h`,
              sub: 'Your current week allocations',
              tone: 'healthy' as const,
              href: '/time-entries',
            },
            {
              title: 'Available hours',
              value: `${Number(Math.max(0, (summary?.available_capacity ?? 0) - (summary?.allocated_hours ?? 0)).toFixed(1))}h`,
              sub: 'Remaining this week',
              tone: 'healthy' as const,
              href: '/leave',
            },
          ]

  return (
    <AppShell active="Home">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">
              {isManager ? 'Portfolio overview' : 'My work overview'}
            </h1>

            <p className="mt-1 text-[11px] text-[#71809a]">
              {isManager
                ? 'Unified Green/Amber/Red health combining capacity, budget variance, and delivery risk.'
                : 'Your assigned projects and capacity for this week.'}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Link
              href="/dashboard/health-model"
              className="inline-flex items-center gap-1.5 rounded-md border border-[#d6e1f2] bg-white px-3 py-2 text-[10px] font-medium text-[#182d51] hover:bg-[#f7f9fc]"
            >
              <HelpCircle className="size-3.5 text-[#2868e8]" />
              How health is calculated
            </Link>

            {isManager && (
              <Link
                href="/projects"
                className="hidden rounded-md bg-[#2868e8] px-4 py-2 text-[10px] font-semibold text-white shadow-sm sm:inline-block"
              >
                Review portfolio →
              </Link>
            )}
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="mt-4 rounded-md border border-[#f3c9ce] bg-[#fff7f8] px-3 py-2 text-[10px] text-[#a12d3a]"
          >
            {error}
          </div>
        )}

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          {cards.map((card, index) => (
            <Link
              key={`${card.title}-${index}`}
              href={card.href}
              className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)] transition-colors hover:border-[#c9dbff]"
            >
              <div className="flex items-center gap-1.5 text-[10px] text-[#61728b]">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    card.tone === 'risk'
                      ? 'bg-[#ea5263]'
                      : card.tone === 'watch'
                        ? 'bg-[#e49a1b]'
                        : 'bg-[#11a875]'
                  }`}
                />
                {card.title}
              </div>

              <div className="mt-1 text-[18px] font-semibold tracking-[-.04em] text-[#182d51]">
                {loading ? '…' : card.value}
              </div>

              <div className="mt-1 text-[9px] text-[#8290a5]">{card.sub}</div>
            </Link>
          ))}
        </div>

        {isManager && (
          <section className="mt-4 rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <TrendingUp className="size-3.5 text-[#2868e8]" />
                <h2 className="text-[12px] font-medium text-[#182d51]">
                  Portfolio health trend (last 14 days)
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[9px] text-[#61728b]">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#11a875]" />
                  Green ({healthCounts.green})
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#e49a1b]" />
                  Amber ({healthCounts.amber})
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#ea5263]" />
                  Red ({healthCounts.red})
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full bg-[#aab3c0]" />
                  Unknown ({healthCounts.unknown})
                </span>
              </div>
            </div>

            {trend.length === 0 ? (
              <div className="mt-3 rounded-lg bg-[#f7f9fc] p-3 text-[10px] text-[#71809a]">
                No snapshots recorded yet. Refresh the dashboard to capture today’s health baseline.
              </div>
            ) : (
              <div className="mt-3 flex items-end gap-3 overflow-x-auto pb-1">
                {trend.map((pt) => {
                  const total = Math.max(
                    1,
                    pt.green + pt.amber + pt.red + pt.unknown,
                  )

                  const greenPct = (pt.green / total) * 100
                  const amberPct = (pt.amber / total) * 100
                  const redPct = (pt.red / total) * 100
                  const unknownPct = (pt.unknown / total) * 100

                  return (
                    <Link
                      key={pt.date}
                      href="/projects/overview"
                      className="min-w-[68px] rounded-lg border border-[#eef1f5] bg-[#fafbfd] p-2.5 text-center hover:border-[#c9dbff] hover:bg-[#f5f9ff]"
                      title={`${pt.date}: Avg Score ${pt.avg_score ?? '—'}/100 · ${pt.green}G ${pt.amber}A ${pt.red}R ${pt.unknown}U – click to view portfolio`}
                    >
                      <div className="mx-auto flex h-16 w-5 flex-col-reverse overflow-hidden rounded bg-[#e8edf4]">
                        <div
                          style={{ height: `${greenPct}%` }}
                          className="bg-[#11a875]"
                        />
                        <div
                          style={{ height: `${amberPct}%` }}
                          className="bg-[#e49a1b]"
                        />
                        <div
                          style={{ height: `${redPct}%` }}
                          className="bg-[#ea5263]"
                        />
                        <div
                          style={{ height: `${unknownPct}%` }}
                          className="bg-[#aab3c0]"
                        />
                      </div>

                      <div className="mt-1.5 text-[10px] font-semibold text-[#182d51]">
                        {pt.avg_score ?? '—'}
                      </div>

                      <div className="text-[8px] text-[#8290a5]">
                        {pt.date.slice(5)}
                      </div>
                    </Link>
                  )
                })}
              </div>
            )}
          </section>
        )}

        <div className="mt-4 grid gap-4 md:grid-cols-[1.75fr_1fr]">
          <section className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
            <div className="flex items-center justify-between">
              <h2 className="text-[12px] font-medium text-[#182d51]">
                {isManager ? 'Project health breakdown' : 'My assigned projects'}
              </h2>

              {isManager && (
                <Link
                  href="/projects/overview"
                  className="text-[10px] font-medium text-[#2868e8] hover:underline"
                >
                  Full portfolio table →
                </Link>
              )}
            </div>

            <div className="mt-3">
              {data?.projects.slice(0, 6).map((project) => {
                const h = project.health
                const status: HealthStatus = h?.status ?? 'unknown'

                const rowBody = (
                  <>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[11px] font-semibold text-[#182d51]">
                          {project.name}
                        </span>

                        {h?.compositeScore != null && (
                          <span className="text-[9px] font-medium text-[#61728b]">
                            ({h.compositeScore}/100)
                          </span>
                        )}
                      </div>

                      <div className="mt-1 text-[9px] text-[#8290a5]">
                        {project.end_date
                          ? `Ends ${day(project.end_date)}`
                          : 'No end date set'}
                        {' · '}
                        {Number(project.allocated_hours)}h allocated
                        {h && isManager && budgetView && h.costVariancePct != null
                          ? ` · Cost var ${h.costVariancePct > 0 ? '+' : ''}${h.costVariancePct}%`
                          : ''}
                      </div>

                      {h?.reasons?.[0] && (
                        <div className="mt-0.5 truncate text-[9px] text-[#61728b]">
                          {h.reasons[0]}
                        </div>
                      )}
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-2.5 py-1 text-[9px] font-medium ${healthBadgeStyle(status)}`}
                    >
                      {healthLabel(status)}
                    </span>
                  </>
                )

                const rowClass =
                  'flex items-center justify-between gap-3 border-b border-[#eef1f5] py-3 last:border-0 hover:bg-[#fafbfd]'

                return isManager ? (
                  <Link
                    key={project.id}
                    href={
                      status === 'red'
                        ? '/projects/delivery-risk'
                        : '/projects/overview'
                    }
                    className={rowClass}
                  >
                    {rowBody}
                  </Link>
                ) : (
                  <div key={project.id} className={rowClass}>
                    {rowBody}
                  </div>
                )
              })}

              {!loading && data?.projects.length === 0 && (
                <div className="py-8 text-center text-[10px] text-[#71809a]">
                  No projects are available in this workspace yet.
                </div>
              )}

              {loading && (
                <div className="py-8 text-center text-[10px] text-[#71809a]">
                  Loading projects…
                </div>
              )}
            </div>
          </section>

          <section className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
            <h2 className="text-[12px] font-medium text-[#182d51]">
              {isManager ? 'Capacity & risk snapshot' : 'My capacity snapshot'}
            </h2>

            <div className="mt-4 flex items-start gap-3">
              <span className="rounded-lg bg-[#edf4ff] p-2 text-[#2868e8]">
                <Users className="size-3.5" />
              </span>

              <div>
                <div className="text-[11px] font-semibold text-[#182d51]">
                  {isManager
                    ? `${summary?.people_count ?? 0} authorized team members`
                    : 'Your weekly capacity'}
                </div>

                <div className="mt-1 text-[9px] text-[#8290a5]">
                  {summary?.weekly_capacity ?? 0}h weekly capacity ·{' '}
                  {Number((summary?.allocated_hours ?? 0).toFixed(1))}h allocated
                </div>
              </div>
            </div>

            {isManager ? (
              <>
                <Link
                  href="/capacity/alerts"
                  className="mt-4 flex items-start gap-3 rounded-md border-t border-[#eef1f5] pt-4 hover:opacity-80"
                >
                  <span className="rounded-lg bg-[#fff7e8] p-2 text-[#e49a1b]">
                    <AlertTriangle className="size-3.5" />
                  </span>

                  <div>
                    <div className="text-[11px] font-semibold text-[#182d51]">
                      {summary?.overloaded_people ?? 0} people over available capacity
                    </div>
                    <div className="mt-1 text-[9px] text-[#8290a5]">
                      Click to resolve capacity overload alerts
                    </div>
                  </div>

                  <ChevronRight className="ml-auto size-3.5 text-[#61728b]" />
                </Link>

                <Link
                  href="/projects/delivery-risk"
                  className="mt-3 flex items-start gap-3 rounded-md border-t border-[#eef1f5] pt-3 hover:opacity-80"
                >
                  <span className="rounded-lg bg-[#fff1f3] p-2 text-[#ea5263]">
                    <ShieldAlert className="size-3.5" />
                  </span>

                  <div>
                    <div className="text-[11px] font-semibold text-[#182d51]">
                      Delivery risk{budgetView ? ' & cost forecast' : ''}
                    </div>
                    <div className="mt-1 text-[9px] text-[#8290a5]">
                      Inspect risk drivers and delivery indicators
                    </div>
                  </div>

                  <ChevronRight className="ml-auto size-3.5 text-[#61728b]" />
                </Link>
              </>
            ) : (
              <Link
                href="/time-entries"
                className="mt-4 flex items-center gap-2 rounded-md border-t border-[#eef1f5] pt-4 text-[10px] font-medium text-[#2868e8] hover:underline"
              >
                Submit weekly hours
                <ChevronRight className="size-3.5" />
              </Link>
            )}

            <div className="mt-4 rounded-md bg-[#f7f9fc] p-3">
              <div className="flex justify-between text-[9px] text-[#71809a]">
                <span>Available hours remaining</span>
                <strong className="text-[#102a55]">
                  {Number(
                    Math.max(
                      0,
                      (summary?.available_capacity ?? 0) -
                        (summary?.allocated_hours ?? 0),
                    ).toFixed(1),
                  )}
                  h
                </strong>
              </div>
            </div>

            {isManager && budgetView && (
              <div className="mt-3 space-y-1.5 border-t border-[#eef1f5] pt-3 text-[9px]">
                <div className="flex items-center justify-between">
                  <span className="text-[#71809a]">Planned budget</span>
                  <span className="font-semibold text-[#182d51]">
                    {money(summary?.planned_budget ?? null)}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-[#71809a]">Committed / actual spend</span>
                  <span className="font-semibold text-[#182d51]">
                    {money(
                      Math.max(
                        summary?.actual_cost ?? 0,
                        summary?.committed_cost ?? 0,
                      ),
                    )}
                  </span>
                </div>
              </div>
            )}

            {isManager && (
              <div className="mt-4 flex items-center justify-between border-t border-[#eef1f5] pt-3">
                <Link
                  href="/planner"
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-[#2868e8] hover:underline"
                >
                  Open capacity planner
                  <FolderKanban className="size-3" />
                </Link>

                <Link
                  href="/reports"
                  className="inline-flex items-center gap-1 text-[10px] font-medium text-[#61728b] hover:text-[#182d51]"
                >
                  <Activity className="size-3" />
                  Reports
                </Link>
              </div>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  )
}
