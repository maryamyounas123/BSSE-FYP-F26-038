'use client'

import { useState, type FormEvent } from 'react'
import { KeyRound, ShieldCheck } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { Toast, cardCls, inputCls, labelCls } from '@/components/modal'
import { cn } from '@/lib/utils'

export default function AccountSecurityPage() {
  const router = useRouter()
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    if (newPassword.length < 12) return setError('New password must contain at least 12 characters.')
    if (newPassword !== confirmPassword) return setError('New password and confirmation do not match.')
    setBusy(true)
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(typeof data.message === 'string' ? data.message : 'Could not change password.')
      setToast('Password changed. Redirecting to sign in…')
      window.setTimeout(() => router.replace('/login'), 900)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not change password.')
    } finally { setBusy(false) }
  }

  return (
    <AppShell active="Password & Security">
      <div className="mx-auto max-w-[720px] px-5 py-7 md:px-7">
        <div className="flex items-center gap-2"><ShieldCheck className="size-5 text-[#2868e8]" /><h1 className="text-[22px] font-semibold text-[#102a55]">Password & security</h1></div>
        <p className="mt-1 text-[11px] text-[#71809a]">Update your password. For security, changing it signs out all active sessions.</p>
        <form onSubmit={submit} className={cn(cardCls, 'mt-6 max-w-[520px]')}>
          <div className="flex items-center gap-2 border-b border-[#e8edf4] pb-4"><KeyRound className="size-4 text-[#2868e8]" /><div><h2 className="text-[13px] font-semibold text-[#102a55]">Change password</h2><p className="mt-0.5 text-[9px] text-[#8290a5]">Use at least 12 characters.</p></div></div>
          <div className="mt-4 space-y-4">
            <label className={labelCls}>Current password<input required type="password" autoComplete="current-password" value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} className={cn(inputCls, 'mt-1')} /></label>
            <label className={labelCls}>New password<input required minLength={12} type="password" autoComplete="new-password" value={newPassword} onChange={(event) => setNewPassword(event.target.value)} className={cn(inputCls, 'mt-1')} /></label>
            <label className={labelCls}>Confirm new password<input required minLength={12} type="password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} className={cn(inputCls, 'mt-1')} /></label>
          </div>
          {error && <p role="alert" className="mt-4 text-[10px] text-[#d9485f]">{error}</p>}
          <div className="mt-5 flex justify-end"><button disabled={busy} className="h-9 rounded-md bg-[#2868e8] px-4 text-[10px] font-semibold text-white disabled:opacity-50">{busy ? 'Updating…' : 'Change password'}</button></div>
        </form>
      </div>
      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}
