'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams, useRouter } from 'next/navigation'
import { Check } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { businessValueOptions, urgencyOptions, shortLabel } from '@/lib/demand-request-store'

type RequestHistory = {
  id: string
  action: 'submitted' | 'approved' | 'rejected' | 'commented'
  comment: string | null
  created_at: string
  actor_name: string
}
type DemandRequest = {
  id: string
  title: string
  outcome: string
  business_value: string
  urgency: string
  skills: string
  target_start: string | null
  target_end: string | null
  budget_cap: number | string | null
  status: 'business_review' | 'portfolio_review' | 'approved' | 'rejected'
  requested_by: string
  created_at: string
  priority_score: number
  history: RequestHistory[]
}

function formatDate(value: string | null) {
  if (!value) return '—'
  return new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })
}

function RequestDetailContent() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const [request, setRequest] = useState<DemandRequest | null>(null)
  const [permissions, setPermissions] = useState<string[]>([])
  const [comment, setComment] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const fetchRequest = useCallback(async () => {
    const [requestResponse, permissionResponse] = await Promise.all([
      fetch(`/api/requests/${encodeURIComponent(id)}`),
      fetch('/api/me/permissions', { cache: 'no-store' }),
    ])
    const requestBody = await requestResponse.json()
    if (!requestResponse.ok || !requestBody.success) throw new Error(requestBody.message || 'Could not load request.')
    const permissionBody = permissionResponse.ok ? await permissionResponse.json() : { permissions: [] }
    return { request: requestBody.request as DemandRequest, permissions: Array.isArray(permissionBody.permissions) ? permissionBody.permissions as string[] : [] }
  }, [id])

  useEffect(() => {
    let active = true
    fetchRequest()
      .then(({ request: loaded, permissions: loadedPermissions }) => {
        if (active) {
          setRequest(loaded)
          setPermissions(loadedPermissions)
        }
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load request.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [fetchRequest])

  useEffect(() => {
    if (!toast) return
    const timer = setTimeout(() => setToast(null), 3000)
    return () => clearTimeout(timer)
  }, [toast])

  const runAction = async (action: 'approve' | 'reject' | 'comment') => {
    if (action === 'comment' && !comment.trim()) return
    setSaving(true)
    setError(null)
    try {
      const response = await fetch(`/api/requests/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, comment: action === 'comment' ? comment : undefined }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not update request.')
      const loaded = await fetchRequest()
      setRequest(loaded.request)
      setPermissions(loaded.permissions)
      setComment('')
      setToast(action === 'comment' ? 'Comment added' : action === 'reject' ? 'Request rejected' : 'Approval recorded')
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : 'Could not update request.')
    } finally {
      setSaving(false)
    }
  }

  const canApprove = !!request && (
    (request.status === 'business_review' && permissions.includes('requests.approve')) ||
    (request.status === 'portfolio_review' && permissions.includes('requests.review'))
  )
  const canDefineTeam = permissions.includes('team_recommendations.assign')
  const approved = request?.status === 'approved'
  const stage = request?.status === 'approved' ? 2 : request?.status === 'portfolio_review' ? 1 : 0
  const primaryClass = 'inline-flex h-8 items-center justify-center rounded-md bg-[#2868e8] px-3.5 text-[10px] font-semibold text-white shadow-[0_2px_5px_rgba(40,104,232,0.2)] hover:bg-[#1f5dd6] disabled:opacity-60'

  if (loading) {
    return <div className="mx-auto max-w-[1120px] px-5 py-10 text-[11px] text-[#71809a]">Loading request…</div>
  }
  if (!request) {
    return <div role="alert" className="mx-auto max-w-[1120px] px-5 py-10 text-[11px] text-[#a12d3a]">{error ?? 'Request not found.'}</div>
  }

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 md:px-7">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[8px] text-[#71809a]"><Link href="/requests" className="hover:text-[#2868e8]">Requests</Link> / {request.id}</p>
          <h1 className="mt-2 text-[20px] font-medium tracking-[-.035em] text-[#102a55]">{request.title}</h1>
          <p className="mt-1.5 text-[11px] text-[#71809a]">Requested by {request.requested_by} · {formatDate(request.created_at)}</p>
        </div>
        {approved && canDefineTeam && (
          <button type="button" onClick={() => router.push(`/team-recommendation?requestId=${encodeURIComponent(request.id)}`)} className={`${primaryClass} self-start`}>
            Define team requirements
          </button>
        )}
      </div>

      {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}

      <div className="mt-6 flex flex-col gap-4">
        <section aria-label="Approval progress" className="rounded-xl border border-[#e8edf4] bg-white px-4 py-3.5 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
          <ol className="mx-auto flex max-w-[540px] items-center">
            {['Submitted', 'Business approval', 'Portfolio approval'].map((title, index) => {
              const done = index === 0 || stage > index
              const current = request.status !== 'rejected' && stage === index
              return (
                <li key={title} className={`flex items-center ${index < 2 ? 'flex-1' : ''}`}>
                  <div className="flex items-center gap-2">
                    <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border text-[8px] ${done ? 'border-[#14a36f] bg-[#14a36f] text-white' : current ? 'border-[#2868e8] text-[#2868e8]' : 'border-[#cfd7e3] text-[#71809a]'}`}>
                      {done ? <Check className="h-3 w-3" strokeWidth={3} /> : index + 1}
                    </span>
                    <div>
                      <p className="whitespace-nowrap text-[10px] font-semibold text-[#102a55]">{title}</p>
                      <p className="text-[7px] text-[#71809a]">{index === 0 ? formatDate(request.created_at) : done ? 'Approved' : current ? 'In review' : 'Waiting'}</p>
                    </div>
                  </div>
                  {index < 2 && <span aria-hidden className="mx-2 h-px flex-1 bg-[#dfe5ee]" />}
                </li>
              )
            })}
          </ol>
          {request.status === 'rejected' && <p className="mt-2 text-center text-[9px] font-semibold text-[#ea5263]">Request rejected</p>}
        </section>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1fr_272px]">
          <section className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
            <h2 className="text-[11px] font-medium text-[#102a55]">Request details</h2>
            <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
              <Detail label="BUSINESS VALUE" value={shortLabel(businessValueOptions, request.business_value)} />
              <Detail label="URGENCY" value={shortLabel(urgencyOptions, request.urgency)} />
              <Detail label="TARGET DATES" value={`${formatDate(request.target_start)} – ${formatDate(request.target_end)}`} />
              <Detail label="BUDGET CAP" value={request.budget_cap === null ? 'Not set' : new Intl.NumberFormat('en-PK', { style: 'currency', currency: 'PKR', maximumFractionDigits: 0 }).format(Number(request.budget_cap))} />
              <Detail label="SKILLS NEEDED" value={request.skills || 'Not specified'} />
              <Detail label="PRIORITY SCORE" value={`${request.priority_score} / 100`} />
            </div>
            <div className="mt-5 border-t border-[#eef1f5] pt-4">
              <p className="text-[7px] font-medium tracking-[.06em] text-[#71809a]">OUTCOME</p>
              <p className="mt-1.5 text-[10px] leading-relaxed text-[#3b4f70]">{request.outcome}</p>
            </div>
          </section>

          <section className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
            <h2 className="text-[11px] font-medium text-[#102a55]">Decision history</h2>
            <ul className="mt-4 flex flex-col gap-4">
              {request.history.map((item) => (
                <li key={item.id} className="flex items-start gap-2.5">
                  <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-[#f1f4f8] text-[6px] font-bold text-[#3b4f70]">
                    {item.actor_name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase()}
                  </span>
                  <div>
                    <p className="text-[10px] font-semibold text-[#102a55]">{item.comment || (item.action === 'submitted' ? 'Request submitted' : `Request ${item.action}`)}</p>
                    <p className="mt-0.5 text-[7px] text-[#71809a]">{item.actor_name} · {new Date(item.created_at).toLocaleString()}</p>
                  </div>
                </li>
              ))}
            </ul>
            <label htmlFor="decision-note" className="mt-4 block text-[8px] font-semibold text-[#102a55]">Add a comment</label>
            <textarea id="decision-note" rows={3} value={comment} onChange={(event) => setComment(event.target.value)} placeholder="Write a decision note..." className="mt-2 w-full resize-y rounded-md border border-[#dce3ed] px-2 py-1.5 text-[9px] text-[#19315b] outline-none placeholder:text-[#a7b1c1] focus:border-[#4a82ed] focus:ring-2 focus:ring-[#dce8ff]" />
            <button type="button" disabled={saving || !comment.trim()} onClick={() => void runAction('comment')} className="mt-1 inline-flex h-7 items-center rounded-md border border-[#dce3ed] bg-white px-3 text-[9px] font-semibold text-[#19315b] hover:bg-[#f5f7fb] disabled:opacity-50">
              Add comment
            </button>
          </section>
        </div>

        {canApprove && (
          <div className="flex justify-end gap-2">
            <button type="button" disabled={saving} onClick={() => void runAction('reject')} className="inline-flex h-8 items-center rounded-md border border-[#f1d3d7] bg-white px-3.5 text-[10px] font-medium text-[#ea5263] hover:bg-[#fff5f6] disabled:opacity-50">Reject</button>
            <button type="button" disabled={saving} onClick={() => void runAction('approve')} className={primaryClass}>{request.status === 'business_review' ? 'Approve stage 1' : 'Approve stage 2'}</button>
          </div>
        )}
      </div>
      {toast && <div role="status" aria-live="polite" className="fixed inset-x-0 bottom-6 z-50 flex justify-center px-4"><span className="rounded-md bg-[#0f3b2e] px-4 py-2.5 text-[9px] font-semibold text-white">{toast}</span></div>}
    </div>
  )
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-[7px] font-medium tracking-[.06em] text-[#71809a]">{label}</p>
      <p className="mt-1.5 text-[10px] font-semibold text-[#102a55]">{value}</p>
    </div>
  )
}

export default function RequestDetailPage() {
  return (
    <AppShell active="Requests">
      <Suspense fallback={<div className="mx-auto max-w-[1120px] px-5 py-10 text-[11px] text-[#71809a]">Loading request…</div>}>
        <RequestDetailContent />
      </Suspense>
    </AppShell>
  )
}
