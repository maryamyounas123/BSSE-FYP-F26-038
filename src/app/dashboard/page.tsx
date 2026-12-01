
'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  ChevronRight,
  FolderKanban,
  Users,
} from 'lucide-react'
import { AppShell } from '@/components/app-shell'

type DashboardProject = {
  id: number
  name: string
  status: string
  start_date: string | null
  end_date: string | null
  budget: string | number | null
  allocated_hours: string | number
}

type DashboardSummary = {
  project_count: number
  active_projects: number
  planning_projects: number
  on_hold_projects: number
  completed_projects: number
  planned_budget: number | null
  people_count: number
  weekly_capacity: number
  available_capacity: number
  allocated_hours: number
  utilization: number
  overloaded_people: number
}

type DashboardData = {
  projects: DashboardProject[]
  summary: DashboardSummary
}

function money(value: number | null) {
  if (value === null) return '—'

  return new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    maximumFractionDigits: 0,
  }).format(value)
}

function day(value: string) {
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString(
    'en-GB',
    {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    },
  )
}

function statusStyle(status: string) {
  if (status === 'active') return 'bg-[#e8fbf2] text-[#11a875]'
  if (status === 'on-hold') return 'bg-[#fff7e8] text-[#e49a1b]'
  if (status === 'completed') return 'bg-[#f1f4f8] text-[#71809a]'
  return 'bg-[#edf4ff] text-[#2868e8]'
}

export default function DashboardPage() {
  const [data, setData] = useState<DashboardData | null>(null)
  const [managerView, setManagerView] = useState<boolean | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function loadDashboard() {
      setLoading(true)
      setError(null)

      try {
        // Dashboard data is the primary request.
        // A permissions request failure must not block dashboard rendering.
        const [dashboardResponse, permissionResponse] = await Promise.all([
          fetch('/api/dashboard', {
            cache: 'no-store',
          }),
          fetch('/api/me/permissions', {
            cache: 'no-store',
          }).catch(() => null),
        ])

        const dashboardBody = await dashboardResponse.json()

        if (!dashboardResponse.ok || !dashboardBody.success) {
          throw new Error(
            dashboardBody.message || 'Could not load portfolio overview.',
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
            // Use the dashboard response as the fallback.
          }
        }

        // The API returns planned_budget as a number for manager access
        // and null for non-manager access.
        const managerFromDashboard =
          dashboardBody.summary?.planned_budget !== null &&
          dashboardBody.summary?.planned_budget !== undefined

        const managerFromPermissions =
          granted === null
            ? managerFromDashboard
            : [
                'projects.manage',
                'people.manage',
                'budget.view',
              ].some((permission) => granted.includes(permission))

        const dashboardData = dashboardBody as DashboardData

        if (!cancelled) {
          setData(dashboardData)
          setManagerView(managerFromPermissions)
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

  const cards = managerView === null
    ? [
        {
          title: 'Loading overview',
          value: '…',
          sub: 'Fetching your workspace data',
          tone: 'healthy',
          href: '/dashboard',
        },
        {
          title: 'Loading overview',
          value: '…',
          sub: 'Fetching your workspace data',
          tone: 'healthy',
          href: '/dashboard',
        },
        {
          title: 'Loading overview',
          value: '…',
          sub: 'Fetching your workspace data',
          tone: 'healthy',
          href: '/dashboard',
        },
        {
          title: 'Loading overview',
          value: '…',
          sub: 'Fetching your workspace data',
          tone: 'healthy',
          href: '/dashboard',
        },
      ]
    : isManager
      ? [
          {
            title: 'Active projects',
            value: summary?.active_projects ?? 0,
            sub: `${summary?.project_count ?? 0} projects in portfolio`,
            tone: 'healthy',
            href: '/projects?status=active',
          },
          {
            title: 'On hold',
            value: summary?.on_hold_projects ?? 0,
            sub: `${summary?.planning_projects ?? 0} planning`,
            tone: summary?.on_hold_projects ? 'watch' : 'healthy',
            href: '/projects?status=on-hold',
          },
          {
            title: 'Planned budget',
            value: money(summary?.planned_budget ?? null),
            sub: 'Across authorized projects',
            tone: 'healthy',
            href: '/projects/cost',
          },
          {
            title: 'Team utilization',
            value: `${summary?.utilization ?? 0}%`,
            sub: `${Number((summary?.allocated_hours ?? 0).toFixed(1))}h of ${Number((summary?.available_capacity ?? 0).toFixed(1))}h available this week`,
            tone: (summary?.utilization ?? 0) > 100 ? 'risk' : 'healthy',
            href: '/planner',
          },
        ]
      : [
          {
            title: 'Assigned projects',
            value: summary?.project_count ?? 0,
            sub: 'Projects with your allocations',
            tone: 'healthy',
            href: '/time-entries',
          },
          {
            title: 'Weekly capacity',
            value: `${summary?.weekly_capacity ?? 0}h`,
            sub: 'Your scheduled weekly capacity',
            tone: 'healthy',
            href: '/time-entries',
          },
          {
            title: 'Allocated hours',
            value: `${summary?.allocated_hours ?? 0}h`,
            sub: 'Your current week allocations',
            tone: 'healthy',
            href: '/time-entries',
          },
          {
            title: 'Available hours',
            value: `${Number(Math.max(0, (summary?.available_capacity ?? 0) - (summary?.allocated_hours ?? 0)).toFixed(1))}h`,
            sub: 'Remaining this week',
            tone: 'healthy',
            href: '/leave',
          },
        ]

  return (
    <AppShell active="Home">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">
              {isManager ? 'Portfolio overview' : 'My work overview'}
            </h1>

            <p className="mt-1 text-[11px] text-[#71809a]">
              {isManager
                ? 'A live view of authorized projects and this week’s team capacity.'
                : 'Your assigned projects and capacity for this week.'}
            </p>
          </div>

          {isManager && (
            <Link
              href="/projects"
              className="hidden rounded-md bg-[#2868e8] px-4 py-2.5 text-[10px] font-semibold text-white shadow-sm sm:block"
            >
              Review portfolio
              <span className="ml-2" aria-hidden="true">
                →
              </span>
            </Link>
          )}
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

              <div className="mt-1 text-[9px] text-[#8290a5]">
                {card.sub}
              </div>
            </Link>
          ))}
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-[1.75fr_1fr]">
          <section className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
            <div className="flex justify-between">
              <h2 className="text-[12px] font-medium text-[#182d51]">
                {isManager ? 'Projects' : 'My assigned projects'}
              </h2>

              {isManager && (
                <Link
                  href="/projects"
                  className="text-[10px] font-medium text-[#2868e8]"
                >
                  View all
                </Link>
              )}
            </div>

            <div className="mt-3">
              {data?.projects.map((project) => {
                const content = (
                  <>
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-semibold text-[#182d51]">
                        {project.name}
                      </div>

                      <div className="mt-1 text-[9px] text-[#8290a5]">
                        {project.end_date
                          ? `Ends ${day(project.end_date)}`
                          : 'No end date set'}
                        {' · '}
                        {Number(project.allocated_hours)}h allocated
                      </div>
                    </div>

                    <span
                      className={`shrink-0 rounded-full px-2 py-1 text-[9px] capitalize ${statusStyle(project.status)}`}
                    >
                      {project.status.replace('-', ' ')}
                    </span>
                  </>
                )

                const className =
                  'flex items-center justify-between gap-3 border-b border-[#eef1f5] py-3 last:border-0 hover:bg-[#fafbfd]'

                return isManager ? (
                  <Link
                    key={project.id}
                    href="/projects"
                    className={className}
                  >
                    {content}
                  </Link>
                ) : (
                  <div key={project.id} className={className}>
                    {content}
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
              {isManager
                ? 'Capacity snapshot'
                : 'My capacity snapshot'}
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
                    Based on current week bookings, approved leave, and holidays
                  </div>
                </div>

                <ChevronRight className="ml-auto size-3.5 text-[#61728b]" />
              </Link>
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
                  {Number(Math.max(0, (summary?.available_capacity ?? 0) - (summary?.allocated_hours ?? 0)).toFixed(1))}h
                </strong>
              </div>
            </div>

            {isManager && (
              <div className="mt-3 flex items-center justify-between border-t border-[#eef1f5] pt-3">
                <span className="text-[9px] text-[#71809a]">
                  Planned project budget
                </span>

                <span className="text-[10px] font-semibold text-[#182d51]">
                  {money(summary?.planned_budget ?? null)}
                </span>
              </div>
            )}

            {isManager && (
              <div className="mt-1 text-[8px] text-[#8290a5]">
                Actual spend is shown once weekly hours and cost rates are configured.
              </div>
            )}

            {isManager && (
              <Link
                href="/planner"
                className="mt-4 inline-flex items-center gap-1 text-[10px] font-medium text-[#2868e8] hover:underline"
              >
                Open capacity planner
                <FolderKanban className="size-3" />
              </Link>
            )}
          </section>
        </div>
      </div>
    </AppShell>
  )
}
