'use client'

import { useCallback, useEffect, useState } from 'react'
import { Download, RefreshCw, ShieldCheck } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { Toast, cardCls, inputCls } from '@/components/modal'
import { cn } from '@/lib/utils'

type AuditEvent = {
  id: number | string
  action: string
  entity_type: string
  entity_id: string | null
  metadata: Record<string, unknown> | null
  created_at: string
  actor_name: string | null
  actor_email: string | null
}

export default function AuditPage() {
  const [events, setEvents] = useState<AuditEvent[]>([])
  const [entity, setEntity] = useState('')
  const [action, setAction] = useState('')
  const [actor, setActor] = useState('')
  const [offset, setOffset] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const query = useCallback(() => {
    const params = new URLSearchParams()
    if (entity.trim()) params.set('entity_type', entity.trim())
    if (action.trim()) params.set('action', action.trim())
    if (actor.trim()) params.set('actor', actor.trim())
    if (from) params.set('from', from)
    if (to) params.set('to', to)
    return params.toString()
  }, [entity, action, actor, from, to])

  const load = useCallback(async () => {
    await Promise.resolve()
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams(query())
      params.set('limit', '100')
      params.set('offset', '0')
      const response = await fetch(`/api/audit?${params.toString()}`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message ?? 'Could not load audit log.')
      const loaded = data.events ?? []
      setEvents(loaded)
      setOffset(loaded.length)
      setHasMore(loaded.length === 100)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load audit log.')
    } finally {
      setLoading(false)
    }
  }, [query])

  async function loadMore() {
    if (loadingMore || !hasMore) return
    setLoadingMore(true)
    try {
      const params = new URLSearchParams(query())
      params.set('limit', '100')
      params.set('offset', String(offset))
      const response = await fetch(`/api/audit?${params.toString()}`, { cache: 'no-store' })
      const data = await response.json()
      if (!response.ok) throw new Error(data.message ?? 'Could not load more audit events.')
      const loaded = data.events ?? []
      setEvents((current) => [...current, ...loaded])
      setOffset((current) => current + loaded.length)
      setHasMore(loaded.length === 100)
    } catch (e) {
      setToast(e instanceof Error ? e.message : 'Could not load more audit events.')
    } finally {
      setLoadingMore(false)
    }
  }

  useEffect(() => {
    let active = true
    void Promise.resolve().then(() => {
      if (active) return load()
    })
    return () => { active = false }
  }, [load])

  async function exportCsv() {
    const response = await fetch(`/api/audit?${query()}&format=csv&limit=500`)
    if (!response.ok) {
      const data = await response.json().catch(() => ({}))
      setToast(data.message ?? 'CSV export failed.')
      return
    }
    const blob = await response.blob()
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'portfolioiq-audit-log.csv'
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <AppShell active="Audit Log">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <div className="flex items-center gap-2"><ShieldCheck className="size-5 text-[#2868e8]" /><h1 className="text-[22px] font-semibold text-[#102a55]">Audit log</h1></div>
            <p className="mt-1 text-[11px] text-[#71809a]">Workspace activity recorded for administrative review.</p>
          </div>
          <button onClick={() => void exportCsv()} className="inline-flex h-9 items-center justify-center gap-2 rounded-md border border-[#dfe7f1] bg-white px-3 text-[10px] font-semibold text-[#3b4f70] hover:bg-[#f7f9fc]"><Download className="size-3.5" /> Export CSV</button>
        </div>

        <section className={cn(cardCls, 'mt-6')}>
          <div className="grid gap-3 md:grid-cols-5">
            <label className="text-[9px] font-semibold text-[#71809a]">Entity type<input value={entity} onChange={(e) => setEntity(e.target.value)} placeholder="e.g. user, allocation" className={cn(inputCls, 'mt-1')} /></label>
            <label className="text-[9px] font-semibold text-[#71809a]">Action contains<input value={action} onChange={(e) => setAction(e.target.value)} placeholder="e.g. created, updated" className={cn(inputCls, 'mt-1')} /></label>
            <label className="text-[9px] font-semibold text-[#71809a]">User name or email<input value={actor} onChange={(e) => setActor(e.target.value)} placeholder="Search an administrator or user" className={cn(inputCls, 'mt-1')} /></label>
            <label className="text-[9px] font-semibold text-[#71809a]">From<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={cn(inputCls, 'mt-1')} /></label>
            <label className="text-[9px] font-semibold text-[#71809a]">To<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={cn(inputCls, 'mt-1')} /></label>
          </div>
          <div className="mt-4 flex items-center justify-between"><p className="text-[9px] text-[#8290a5]">Showing {events.length} records.</p><button onClick={() => void load()} className="inline-flex h-8 items-center gap-2 rounded-md bg-[#2868e8] px-3 text-[10px] font-semibold text-white"><RefreshCw className="size-3" /> Apply filters</button></div>
        </section>

        <section className={cn(cardCls, 'mt-4 p-0')}>
          {loading ? <p className="p-8 text-center text-[11px] text-[#8290a5]">Loading audit events…</p> : error ? <p role="alert" className="p-8 text-center text-[11px] text-[#d9485f]">{error}</p> : events.length === 0 ? <p className="p-8 text-center text-[11px] text-[#8290a5]">No audit events match these filters.</p> : (
            <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left"><thead className="bg-[#f7f9fc]"><tr className="text-[8px] uppercase tracking-wider text-[#71809a]"><th className="px-4 py-3">Time</th><th className="px-4 py-3">Action</th><th className="px-4 py-3">Entity</th><th className="px-4 py-3">Performed by</th><th className="px-4 py-3">Details</th></tr></thead><tbody>{events.map((event) => <tr key={String(event.id)} className="border-t border-[#e8edf4] align-top text-[10px] text-[#3b4f70]"><td className="whitespace-nowrap px-4 py-3">{new Date(event.created_at).toLocaleString()}</td><td className="px-4 py-3 font-semibold text-[#102a55]">{event.action}</td><td className="px-4 py-3">{event.entity_type}{event.entity_id ? ` #${event.entity_id}` : ''}</td><td className="px-4 py-3">{event.actor_name ?? 'System'}<span className="block text-[8px] text-[#8290a5]">{event.actor_email ?? ''}</span></td><td className="max-w-[320px] px-4 py-3"><pre className="whitespace-pre-wrap break-words text-[8px] text-[#71809a]">{JSON.stringify(event.metadata ?? {}, null, 2)}</pre></td></tr>)}</tbody></table></div>
          )}
          {!loading && hasMore && <div className="border-t border-[#e8edf4] p-3 text-center"><button type="button" onClick={() => void loadMore()} disabled={loadingMore} className="h-8 rounded-md border border-[#dfe7f1] bg-white px-4 text-[10px] font-semibold text-[#3b4f70] disabled:opacity-50">{loadingMore ? 'Loading…' : 'Load more'}</button></div>}
        </section>
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}
