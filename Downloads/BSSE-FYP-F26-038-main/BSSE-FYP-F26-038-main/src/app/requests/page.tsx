'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'

type RequestItem = {
  id: string
  title: string
  business_value: string
  urgency: string
  status: string
  requested_by: string
  priority_score: number
  created_at: string
}

const statusLabel: Record<string, string> = {
  business_review: 'Business review',
  portfolio_review: 'Portfolio review',
  approved: 'Approved',
  rejected: 'Rejected',
}

export default function RequestsPage() {
  const { can } = useWorkspacePermissions()
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/requests')
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load requests.')
        return body.requests as RequestItem[]
      })
      .then((items) => { if (active) setRequests(items) })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load requests.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  return (
    <AppShell active="Requests">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">Demand requests</h1>
            <p className="mt-1 text-[11px] text-[#71809a]">Review persisted requests, approval status, and priority ranking.</p>
          </div>
          {can('requests.create') && <Link href="/requests/new" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2868e8] px-3.5 text-[10px] font-semibold text-white shadow-sm hover:bg-[#1f5dd6]">
            <Plus className="size-3.5" /> New request
          </Link>}
        </div>
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-3 text-[10px] text-[#a12d3a]">{error}</p>}
        <section className="mt-5 overflow-hidden rounded-xl border border-[#e8edf4] bg-white shadow-[0_3px_12px_rgba(33,59,95,.04)]">
          <div className="grid grid-cols-[1fr_auto] border-b border-[#e8edf4] bg-[#f7f9fc] px-4 py-2.5 text-[8px] font-bold uppercase tracking-[.08em] text-[#8290a5] sm:grid-cols-[1fr_130px_100px_95px]">
            <span>Request</span><span className="hidden sm:block">Requested by</span><span>Priority</span><span>Status</span>
          </div>
          {requests.map((item) => (
            <Link key={item.id} href={`/requests/${item.id}`} className="grid grid-cols-[1fr_auto] items-center gap-3 border-b border-[#eef1f5] px-4 py-3 last:border-0 hover:bg-[#f7f9fc] sm:grid-cols-[1fr_130px_100px_95px]">
              <span className="min-w-0">
                <span className="block truncate text-[11px] font-semibold text-[#102a55]">{item.title}</span>
                <span className="mt-1 block text-[8px] text-[#71809a]">{item.business_value} · {item.urgency}</span>
              </span>
              <span className="hidden truncate text-[9px] text-[#3b4f70] sm:block">{item.requested_by}</span>
              <span className="text-[10px] font-semibold text-[#2868e8]">{item.priority_score}/100</span>
              <span className="rounded-full bg-[#edf4ff] px-2 py-1 text-center text-[8px] font-medium text-[#2868e8]">{statusLabel[item.status] ?? item.status}</span>
            </Link>
          ))}
          {!loading && requests.length === 0 && <p className="px-4 py-10 text-center text-[10px] text-[#71809a]">No requests yet. Submit a demand request to begin.</p>}
          {loading && <p className="px-4 py-10 text-center text-[10px] text-[#71809a]">Loading requests…</p>}
        </section>
      </div>
    </AppShell>
  )
}
