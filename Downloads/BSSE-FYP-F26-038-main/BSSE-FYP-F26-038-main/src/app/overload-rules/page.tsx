'use client'

import { useEffect, useState } from 'react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'

type Rule = {
  warning_threshold: number
  critical_threshold: number
  consecutive_weeks: number
  enabled: boolean
}

export default function OverloadRulesPage() {
  const { can } = useWorkspacePermissions()
  const [rule, setRule] = useState<Rule>({
    warning_threshold: 90,
    critical_threshold: 120,
    consecutive_weeks: 1,
    enabled: true,
  })
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/overload-rules')
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load overload rules.')
        return body.rule as Rule
      })
      .then((loaded) => { if (active) setRule(loaded) })
      .catch((loadError: unknown) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load rules.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const save = async () => {
    setError(null)
    setMessage(null)
    setSaving(true)
    try {
      const response = await fetch('/api/overload-rules', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(rule),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not save overload rules.')
      setRule(body.rule)
      setMessage('Rules saved and applied to the capacity alerts inbox.')
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save rules.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <AppShell active="Overload Rules">
      <div className="mx-auto max-w-[760px] px-5 py-7 md:px-7">
        <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">Overload rules</h1>
        <p className="mt-1 text-[11px] text-[#71809a]">Configure tenant-wide warning thresholds and how many consecutive weeks trigger alerts.</p>
        {error && <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}
        {message && <p role="status" className="mt-4 rounded-md border border-[#c9ead9] bg-[#f1fbf6] p-2 text-[10px] text-[#13744e]">{message}</p>}
        {can('capacity.manage') && <section className="mt-5 space-y-4 rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
          <label className="block text-[10px] font-semibold text-[#102a55]">Warning threshold (% of available capacity)
            <input type="number" min="1" max="300" step="1" value={rule.warning_threshold} onChange={(event) => setRule({ ...rule, warning_threshold: Number(event.target.value) })} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px] sm:max-w-[220px]" />
          </label>
          <label className="block text-[10px] font-semibold text-[#102a55]">Critical threshold (%)
            <input type="number" min="1" max="300" step="1" value={rule.critical_threshold} onChange={(event) => setRule({ ...rule, critical_threshold: Number(event.target.value) })} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px] sm:max-w-[220px]" />
          </label>
          <label className="block text-[10px] font-semibold text-[#102a55]">Consecutive weeks
            <input type="number" min="1" max="12" step="1" value={rule.consecutive_weeks} onChange={(event) => setRule({ ...rule, consecutive_weeks: Number(event.target.value) })} className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px] sm:max-w-[220px]" />
          </label>
          <label className="flex items-center gap-2 text-[10px] text-[#3b4f70]">
            <input type="checkbox" checked={rule.enabled} onChange={(event) => setRule({ ...rule, enabled: event.target.checked })} className="accent-[#2868e8]" />
            Enable overload alerts
          </label>
          {rule.critical_threshold < rule.warning_threshold && <p className="text-[9px] text-[#ea5263]">Critical threshold must be at least the warning threshold.</p>}
          <button type="button" disabled={loading || saving || rule.critical_threshold < rule.warning_threshold} onClick={() => void save()} className="h-8 rounded-md bg-[#2868e8] px-4 text-[10px] font-semibold text-white disabled:opacity-50">{saving ? 'Saving…' : 'Save rules'}</button>
        </section>}
      </div>
    </AppShell>
  )
}
