'use client'

import Link from 'next/link'
import { useEffect, useState } from 'react'
import { AppShell } from '@/components/app-shell'

type RequestItem = {
  id: string
  title: string
  outcome: string
  business_value: string
  urgency: string
  budget_cap: number | string | null
  status: string
  priority_score: number
}

export default function PrioritisationPage() {
  const [requests, setRequests] = useState<RequestItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/requests')
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load priority ranking.')
        return body.requests as RequestItem[]
      })
      .then((items) => { if (active) setRequests(items) })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load ranking.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  return (
    <AppShell active="Prioritisation Ranking">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">Prioritisation ranking</h1>
        <p className="mt-1 text-[11px] text-[#71809a]">Requests ordered by persisted business-value and urgency scores (maximum 100).</p>
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}
        <section className="mt-5 overflow-hidden rounded-xl border border-[#e8edf4] bg-white shadow-[0_3px_12px_rgba(33,59,95,.04)]">
          {requests.map((request, index) => (
            <Link key={request.id} href={`/requests/${request.id}`} className="grid grid-cols-[36px_1fr_auto] items-center gap-3 border-b border-[#eef1f5] px-4 py-3 last:border-0 hover:bg-[#f7f9fc]">
              <span className="grid size-7 place-items-center rounded-full bg-[#edf4ff] text-[10px] font-bold text-[#2868e8]">{index + 1}</span>
              <span className="min-w-0"><span className="block truncate text-[11px] font-semibold text-[#102a55]">{request.title}</span><span className="mt-1 block truncate text-[9px] text-[#71809a]">{request.business_value} · {request.urgency} · {request.status.replace('_', ' ')}</span></span>
              <span className="text-right"><span className="block text-[13px] font-semibold text-[#2868e8]">{request.priority_score}</span><span className="text-[7px] text-[#8290a5]">/ 100</span></span>
            </Link>
          ))}
          {!loading && requests.length === 0 && <p className="px-4 py-10 text-center text-[10px] text-[#71809a]">No demand requests are available to rank.</p>}
          {loading && <p className="px-4 py-10 text-center text-[10px] text-[#71809a]">Loading ranking…</p>}
        </section>
      </div>
    </AppShell>
  )
}
