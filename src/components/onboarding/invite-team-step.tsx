'use client'
import { useEffect, useState } from 'react'
import { Copy, X } from 'lucide-react'
import { onboardingApi } from './api'
import { ErrorText, Field, Select, StepFooter, StepHeader, inputCls } from './ui'
import type { Invite, StepProps } from './types'

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const nameFromEmail = (email: string) => email.split('@')[0].split(/[._-]+/).filter(Boolean).map(p => p[0].toUpperCase() + p.slice(1)).join(' ')
const initials = (name: string) => name.split(' ').filter(Boolean).slice(0, 2).map(p => p[0]?.toUpperCase()).join('')

export function InviteTeamStep({ options, onNext, onBack }: StepProps) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState(options.defaults.inviteRole)
  const [invites, setInvites] = useState<Invite[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => { onboardingApi.listInvites().then(setInvites).catch(() => {}) }, [])

  async function add() {
    setError('')
    const value = email.trim().toLowerCase()
    if (!EMAIL_RE.test(value)) return setError('Enter a valid email address.')
    setBusy(true)
    try { const invite = await onboardingApi.addInvite(value, role); setInvites(l => [...l, invite]); setEmail('') }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not add invite.') }
    finally { setBusy(false) }
  }

  async function remove(id: number) {
    try { await onboardingApi.removeInvite(id); setInvites(l => l.filter(i => i.id !== id)) }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not remove invite.') }
  }

  return (
    <>
      <StepHeader title="Invite your team" subtitle="Invite key people now. You can add more later." onContinue={onNext} />
      <div className="mt-6 grid gap-4 sm:grid-cols-[1.4fr_1fr]">
        <Field id="ie" label="Email address">
          <input id="ie" type="email" value={email} placeholder="colleague@company.com" className={inputCls}
            onChange={e => setEmail(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add() } }} />
        </Field>
        <Field id="ir" label="Role"><Select id="ir" value={role} onChange={setRole} options={options.inviteRoles} /></Field>
      </div>
      <button type="button" disabled={busy} onClick={add} className="mt-3 text-[12px] font-semibold text-[#2868e8] hover:underline disabled:opacity-60">+ Add person</button>

      <ul className="mt-4 space-y-2">
        {invites.map(inv => {
          const name = nameFromEmail(inv.email)
          return (
            <li key={inv.id} className="flex items-center justify-between rounded-xl border border-slate-200 px-3 py-2.5">
              <div className="flex items-center gap-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#e8eefc] text-[10px] font-bold text-[#2b4a8f]">{initials(name)}</span>
                <div><p className="text-[13px] font-semibold leading-tight">{name}</p><p className="text-[11px] text-slate-500">{inv.email} · {inv.role}</p></div>
              </div>
              <div className="flex items-center gap-2">
                {inv.emailSent === false ? <button type="button" onClick={() => inv.inviteUrl && void navigator.clipboard.writeText(inv.inviteUrl)} className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-1 text-[10px] font-semibold text-amber-700"><Copy className="size-3" />Copy invite link</button> : <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700">Invitation sent</span>}
                <button type="button" aria-label={`Remove ${inv.email}`} onClick={() => remove(inv.id)} className="text-slate-400 hover:text-red-500"><X className="h-3.5 w-3.5" /></button>
              </div>
            </li>
          )
        })}
      </ul>
      <ErrorText>{error}</ErrorText>
      <StepFooter onBack={onBack} />
    </>
  )
}
