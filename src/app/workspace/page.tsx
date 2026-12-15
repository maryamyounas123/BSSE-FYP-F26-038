'use client'

import { useEffect, useState, type FormEvent } from 'react'
import { Copy, Save, Settings2 } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { Toast, cardCls, inputCls, labelCls } from '@/components/modal'
import { cn } from '@/lib/utils'

type WorkspaceSettings = {
  companyName: string; workspaceSlug: string | null; companySize: string; country: string; teamSize: number
  location: string; currency: string; workWeek: string; hoursPerDay: number; timezone: string; threshold: string
  onboardingCompleted: boolean; industry: string; companyDescription: string; website: string; contactEmail: string; contactPhone: string; logoUrl: string
}

const choices = {
  companySize: ['1-10 people', '11-30 people', '31-50 people', '51-100 people', '100+ people'],
  country: ['Pakistan', 'United Arab Emirates', 'Saudi Arabia', 'United Kingdom', 'United States', 'Other'],
  location: ['Lahore, Pakistan', 'Karachi, Pakistan', 'Islamabad, Pakistan', 'Dubai, UAE', 'London, UK', 'New York, USA', 'Other'],
  currency: ['PKR — Pakistani Rupee', 'USD — US Dollar', 'AED — UAE Dirham', 'GBP — British Pound', 'EUR — Euro'],
  workWeek: ['Monday – Friday', 'Monday – Saturday', 'Sunday – Thursday'],
  timezone: ['Asia/Karachi (PKT)', 'Asia/Dubai (GST)', 'Europe/London (GMT)', 'America/New_York (EST)'],
  threshold: ['80% healthy', '90% healthy', '100% healthy'],
  industry: ['Software & Technology', 'Information Technology Services', 'Finance & Banking', 'Healthcare', 'Education', 'Retail & E-commerce', 'Telecommunications', 'Manufacturing', 'Consulting & Professional Services', 'Other'],
}

export default function WorkspacePage() {
  const [settings, setSettings] = useState<WorkspaceSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/onboarding/settings', { cache: 'no-store' }).then(async (r) => {
      const data = await r.json()
      if (!r.ok) throw new Error(data.message ?? 'Could not load workspace settings.')
      if (active) setSettings(data.settings)
    }).catch((e) => { if (active) setError(e instanceof Error ? e.message : 'Could not load settings.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  function update<K extends keyof WorkspaceSettings>(key: K, value: WorkspaceSettings[K]) {
    setSettings((old) => old ? { ...old, [key]: value } : old)
  }

  async function save(event: FormEvent) {
    event.preventDefault()
    if (!settings) return
    setSaving(true); setError(null)
    try {
      const payload = Object.fromEntries(
        Object.entries(settings).filter(([key]) => key !== 'workspaceSlug'),
      )
      const response = await fetch('/api/onboarding/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
      const data = await response.json()
      if (!response.ok) throw new Error([data.message ?? 'Could not save settings.', data.detail].filter(Boolean).join(': '))
      setToast('Workspace settings saved.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save settings.') } finally { setSaving(false) }
  }

  return (
    <AppShell active="Workspace Settings">
      <div className="mx-auto max-w-[920px] px-5 py-7 md:px-7">
        <div className="flex items-center gap-2"><Settings2 className="size-5 text-[#2868e8]" /><h1 className="text-[22px] font-semibold text-[#102a55]">Workspace settings</h1></div>
        <p className="mt-1 text-[11px] text-[#71809a]">Company identity, working calendar and capacity defaults.</p>
        {loading ? <div className={cn(cardCls, 'mt-6 text-[11px] text-[#8290a5]')}>Loading settings…</div> : settings ? (
          <form onSubmit={save} className={cn(cardCls, 'mt-6')}>
            <div className="flex flex-col gap-2 border-b border-[#e8edf4] pb-4 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-[13px] font-semibold text-[#102a55]">Company profile</h2><p className="mt-1 text-[9px] text-[#8290a5]">The company name appears in the workspace and sign-in page.</p></div><div className="flex items-center gap-2 rounded-md bg-[#f7f9fc] px-3 py-2"><span className="text-[8px] text-[#8290a5]">Workspace link</span><span className="max-w-[220px] truncate text-[9px] font-semibold text-[#3b4f70]">{settings.workspaceSlug ?? 'Not available'}</span><button type="button" title="Copy workspace slug" onClick={() => { if (settings.workspaceSlug) { void navigator.clipboard.writeText(`${window.location.origin}/login?workspace=${settings.workspaceSlug}`); setToast('Workspace sign-in link copied.') } }}><Copy className="size-3 text-[#2868e8]" /></button></div></div>
            <div className="mt-5 grid gap-4 sm:grid-cols-2">
              <label className={labelCls}>Industry<select value={settings.industry || 'Software & Technology'} onChange={(e) => update('industry', e.target.value)} className={cn(inputCls, 'mt-1')}>{choices.industry.map((v) => <option key={v}>{v}</option>)}</select></label>
              <label className={labelCls}>Company website<input type="url" placeholder="https://company.com" value={settings.website || ''} onChange={(e) => update('website', e.target.value)} className={cn(inputCls, 'mt-1')} /></label>
              <label className={labelCls}>Contact email<input type="email" value={settings.contactEmail || ''} onChange={(e) => update('contactEmail', e.target.value)} className={cn(inputCls, 'mt-1')} /></label>
              <label className={labelCls}>Contact phone<input type="tel" value={settings.contactPhone || ''} onChange={(e) => update('contactPhone', e.target.value)} className={cn(inputCls, 'mt-1')} /></label>
              <label className={labelCls}>Company logo URL<input type="url" placeholder="https://company.com/logo.png" value={settings.logoUrl || ''} onChange={(e) => update('logoUrl', e.target.value)} className={cn(inputCls, 'mt-1')} /></label>
              <label className={labelCls + ' sm:col-span-2'}>Company description<textarea rows={3} maxLength={1000} value={settings.companyDescription || ''} onChange={(e) => update('companyDescription', e.target.value)} className={cn(inputCls, 'mt-1 h-auto py-2')} /></label>
              <label className={labelCls}>Company name<input required minLength={2} maxLength={150} value={settings.companyName} onChange={(e) => update('companyName', e.target.value)} className={cn(inputCls, 'mt-1')} /></label>
              <label className={labelCls}>Company size<select value={settings.companySize} onChange={(e) => update('companySize', e.target.value)} className={cn(inputCls, 'mt-1')}>{choices.companySize.map((v) => <option key={v}>{v}</option>)}</select></label>
              <label className={labelCls}>Country<select value={settings.country} onChange={(e) => update('country', e.target.value)} className={cn(inputCls, 'mt-1')}>{choices.country.map((v) => <option key={v}>{v}</option>)}</select></label>
              <label className={labelCls}>Office location<select value={settings.location} onChange={(e) => update('location', e.target.value)} className={cn(inputCls, 'mt-1')}>{choices.location.map((v) => <option key={v}>{v}</option>)}</select></label>
              <label className={labelCls}>Planned team size<input type="number" min={1} max={100000} value={settings.teamSize} onChange={(e) => update('teamSize', Number(e.target.value))} className={cn(inputCls, 'mt-1')} /></label>
              <label className={labelCls}>Currency<select value={settings.currency} onChange={(e) => update('currency', e.target.value)} className={cn(inputCls, 'mt-1')}>{choices.currency.map((v) => <option key={v}>{v}</option>)}</select></label>
              <label className={labelCls}>Working week<select value={settings.workWeek} onChange={(e) => update('workWeek', e.target.value)} className={cn(inputCls, 'mt-1')}>{choices.workWeek.map((v) => <option key={v}>{v}</option>)}</select></label>
              <label className={labelCls}>Hours per day<input type="number" min={1} max={24} step="0.5" value={settings.hoursPerDay} onChange={(e) => update('hoursPerDay', Number(e.target.value))} className={cn(inputCls, 'mt-1')} /></label>
              <label className={labelCls}>Time zone<select value={settings.timezone} onChange={(e) => update('timezone', e.target.value)} className={cn(inputCls, 'mt-1')}>{choices.timezone.map((v) => <option key={v}>{v}</option>)}</select></label>
              <label className={labelCls}>Healthy capacity threshold<select value={settings.threshold} onChange={(e) => update('threshold', e.target.value)} className={cn(inputCls, 'mt-1')}>{choices.threshold.map((v) => <option key={v}>{v}</option>)}</select></label>
            </div>
            {error && <p role="alert" className="mt-4 text-[10px] text-[#d9485f]">{error}</p>}
            <div className="mt-6 flex justify-end"><button disabled={saving} className="inline-flex h-9 items-center gap-2 rounded-md bg-[#2868e8] px-4 text-[10px] font-semibold text-white disabled:opacity-50"><Save className="size-3.5" />{saving ? 'Saving…' : 'Save settings'}</button></div>
          </form>
        ) : <div role="alert" className={cn(cardCls, 'mt-6 text-[11px] text-[#d9485f]')}>{error ?? 'Workspace settings are unavailable.'}</div>}
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}
