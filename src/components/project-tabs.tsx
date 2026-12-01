'use client'

import Link from 'next/link'
import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

const tabs = [
  { label: 'Overview', href: '/projects/overview' },
  { label: 'Delivery risk', href: '/projects/delivery-risk' },
  { label: 'Team & allocation', href: '/projects/team-allocation' },
  { label: 'Cost', href: '/projects/cost' },
  { label: 'Weekly status', href: '/projects/weekly-status' },
]

export function ProjectHeader({
  title,
  subtitle,
  activeTab,
  action,
  projectName = 'Projects',
  projectHref = '/projects/overview',
}: {
  title: string
  subtitle: string
  activeTab: string
  action?: ReactNode
  projectName?: string
  projectHref?: string
}) {
  return (
    <>
      <nav aria-label="Breadcrumb" className="text-[10px] text-[#71809a]">
        <Link href="/projects" className="hover:text-[#2868e8]">Projects</Link>
        <span className="mx-1">/</span>
        <Link href={projectHref} className="hover:text-[#2868e8]">{projectName}</Link>
      </nav>
      <div className="mt-1 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">{title}</h1>
          <p className="mt-1 text-[11px] text-[#71809a]">{subtitle}</p>
        </div>
        {action}
      </div>
      <div className="mt-5 overflow-x-auto border-b border-[#e8edf4]">
        <div className="flex min-w-max gap-6" role="tablist">
          {tabs.map((t) => {
            const active = t.label === activeTab
            return (
              <Link
                key={t.href}
                href={t.href}
                role="tab"
                aria-selected={active}
                className={cn(
                  '-mb-px border-b-2 pb-2.5 text-[11px] transition-colors',
                  active ? 'border-[#2868e8] font-medium text-[#2868e8]' : 'border-transparent text-[#3b4f70] hover:text-[#2868e8]',
                )}
              >
                {t.label}
              </Link>
            )
          })}
        </div>
      </div>
    </>
  )
}

export type Status = 'healthy' | 'watch' | 'risk' | 'planned'

const badgeStyles: Record<Status, string> = {
  healthy: 'bg-[#e8fbf2] text-[#11a875]',
  watch: 'bg-[#fff7e8] text-[#e49a1b]',
  risk: 'bg-[#fff0f1] text-[#ea5263]',
  planned: 'bg-[#f5f7fb] text-[#71809a]',
}

export function StatusBadge({ status, children }: { status: Status; children: ReactNode }) {
  return <span className={cn('inline-flex rounded-full px-2 py-1 text-[9px] font-medium', badgeStyles[status])}>{children}</span>
}
