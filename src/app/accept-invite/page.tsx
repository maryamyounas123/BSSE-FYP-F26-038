'use client'

import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import Link from 'next/link'
import { Loader2, ArrowRight } from 'lucide-react'

type Invitation = { email: string; role: string; company_name: string; expires_at: string }

function AcceptInviteForm() {
  const params = useSearchParams()
  const router = useRouter()
  const token = params.get('token') ?? ''
  const [invitation, setInvitation] = useState<Invitation | null>(null)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (!token) return () => { active = false }
    fetch(`/api/auth/accept-invite?token=${encodeURIComponent(token)}`)
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.message || 'Invitation link is invalid or expired.')
        if (active) setInvitation(body.invitation)
      })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Unable to verify invitation.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [token])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (password !== confirm) { setError('Passwords do not match.'); return }
    setSaving(true)
    try {
      const response = await fetch('/api/auth/accept-invite', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, name, password }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.message || 'Unable to accept invitation.')
      router.replace(`/login?workspace=${encodeURIComponent(body.workspaceSlug)}&invited=success`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept invitation.')
      setSaving(false)
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#f7f9fc] px-4 py-10 text-[#102a55]">
      <section className="w-full max-w-[420px] rounded-2xl border border-[#e8edf4] bg-white p-7 shadow-[0_12px_36px_rgba(16,42,85,.08)]">
        <div className="mb-6 flex items-center gap-2"><span className="grid size-8 place-items-center rounded-lg bg-[#2868e8] text-sm font-bold text-white">{invitation?.company_name?.slice(0, 1).toUpperCase() || 'W'}</span><span className="text-[13px] font-semibold">{invitation?.company_name || 'Workspace invitation'}</span></div>
        <h1 className="text-[22px] font-semibold tracking-[-.03em]">Accept your invitation</h1>
        {loading && token ? <div className="mt-8 flex justify-center"><Loader2 className="size-5 animate-spin text-[#2868e8]" /></div> : invitation ? <>
          <p className="mt-2 text-[12px] leading-5 text-[#71809a]">You are joining as <strong className="text-[#3b4f70]">{invitation.role}</strong>. Invitation sent to {invitation.email}.</p>
          <form onSubmit={submit} className="mt-6 space-y-4">
            <label className="block text-[11px] font-medium">Full name<input required minLength={2} value={name} onChange={e => setName(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-[#dce3ed] px-3 text-[12px] outline-none focus:border-[#4a82ed]" /></label>
            <label className="block text-[11px] font-medium">Create password<input required minLength={12} type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-[#dce3ed] px-3 text-[12px] outline-none focus:border-[#4a82ed]" /><span className="mt-1 block text-[9px] text-[#8290a5]">Use at least 12 characters.</span></label>
            <label className="block text-[11px] font-medium">Confirm password<input required minLength={12} type="password" autoComplete="new-password" value={confirm} onChange={e => setConfirm(e.target.value)} className="mt-1.5 h-10 w-full rounded-lg border border-[#dce3ed] px-3 text-[12px] outline-none focus:border-[#4a82ed]" /></label>
            {error && <p role="alert" className="text-[11px] text-[#c43a4a]">{error}</p>}
            <button disabled={saving} className="flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-[#2868e8] text-[12px] font-semibold text-white disabled:opacity-60">{saving ? <Loader2 className="size-4 animate-spin" /> : <>Accept invitation <ArrowRight className="size-3.5" /></>}</button>
          </form>
        </> : <><p role="alert" className="mt-3 text-[12px] text-[#c43a4a]">{error || 'Invitation link is missing.'}</p><Link href="/login" className="mt-6 inline-block text-[11px] font-semibold text-[#2868e8]">Back to sign in</Link></>}
      </section>
    </main>
  )
}

export default function AcceptInvitePage() {
  return <Suspense fallback={<main className="min-h-screen bg-[#f7f9fc]" />}><AcceptInviteForm /></Suspense>
}
