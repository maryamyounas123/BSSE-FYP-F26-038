'use client'

import { Suspense, useEffect, useState } from 'react'
import { ArrowLeft, Check, Loader2 } from 'lucide-react'
import { useRouter, useSearchParams } from 'next/navigation'

function Logo() {
  return <div className="flex items-center gap-2.5"><span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#2868e8] text-[13px] font-bold text-white">P</span><span className="text-[15px] font-semibold tracking-[-0.02em] text-white">PortfolioIQ</span></div>
}

function ResetForm() {
  const router = useRouter()
  const params = useSearchParams()
  const token = params.get('token') ?? ''
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    if (!success) return
    const timeout = window.setTimeout(() => router.replace('/'), 2500)
    return () => window.clearTimeout(timeout)
  }, [router, success])

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!token) return setError('Reset link is missing or broken')
    if (password.length < 12) return setError('Use at least 12 characters')
    if (password !== confirm) return setError('Passwords do not match')

    setLoading(true)
    try {
      const response = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, password }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.message || 'Unable to reset password')
      setSuccess(true)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to reset password')
    } finally {
      setLoading(false)
    }
  }

  return <main className="min-h-screen bg-white font-sans text-[#122a55]"><div className="flex min-h-screen flex-col md:flex-row">
    <section className="relative min-h-[300px] overflow-hidden bg-[#192f5b] px-8 py-8 text-white md:flex md:w-1/2 md:min-h-screen md:flex-col md:px-12 md:py-9">
      <div aria-hidden="true" className="pointer-events-none absolute -right-[280px] -top-[210px] hidden h-[880px] w-[880px] rounded-full border border-[#284575]/70 md:block" /><div aria-hidden="true" className="pointer-events-none absolute -right-[175px] -top-[105px] hidden h-[670px] w-[670px] rounded-full border border-[#284575]/70 md:block" /><div aria-hidden="true" className="pointer-events-none absolute -right-[78px] -top-[5px] hidden h-[475px] w-[475px] rounded-full border border-[#284575]/80 md:block" />
      <header className="relative z-10"><Logo /></header>
      <div className="relative z-10 mt-12 md:my-auto md:mt-0 md:max-w-[470px]"><span className="inline-flex rounded-full bg-[#294678] px-2.5 py-1 text-[8px] font-bold uppercase text-[#b8d0f5]">Account access</span><h1 className="mt-5 text-[38px] font-medium leading-[1.04] tracking-[-0.045em] md:text-[40px]">Choose a new<br className="hidden md:block" /> password.</h1><p className="mt-5 max-w-[405px] text-[13px] leading-[1.5] text-[#a4bce5]">Create a secure password to get back into your portfolio.</p></div>
    </section>
    <section className="flex flex-1 items-center justify-center bg-white px-7 py-10 md:w-1/2 md:px-10 lg:px-14"><div className="w-full max-w-[300px] sm:max-w-[360px]">
      <button type="button" onClick={() => router.push('/')} className="mb-6 flex items-center gap-1 text-[10px] text-[#71809a] hover:text-[#2868e8]"><ArrowLeft className="h-3 w-3" />Back to login</button>
      {success ? <div className="text-center"><div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#e8fbf2]"><Check className="h-4 w-4 text-[#00a86b]" strokeWidth={2.5} /></div><h2 className="mt-4 text-[13px] font-medium text-[#102a55]">Password updated</h2><p className="mt-2 text-[11px] text-[#71809a]">Your password was changed. Redirecting you to login...</p></div> : <><h2 className="text-[13px] font-medium text-[#102a55]">New password</h2><p className="mt-3 text-[11px] text-[#102a55]">Choose a new password for your account.</p><form onSubmit={handleSubmit} className="mt-4 space-y-3">
        <div><label htmlFor="new-password" className="mb-1.5 block text-[10px] font-medium text-[#17305c]">New password</label><input id="new-password" type="password" required minLength={12} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} className="h-8 w-full rounded-md border border-[#dce3ed] px-3 text-[11px] text-[#19315b] outline-none focus:border-[#4a82ed] focus:ring-2 focus:ring-[#dce8ff]" /><p className="mt-1 text-[9px] text-[#71809a]">Use at least 12 characters.</p></div>
        <div><label htmlFor="confirm-password" className="mb-1.5 block text-[10px] font-medium text-[#17305c]">Confirm password</label><input id="confirm-password" type="password" required minLength={12} autoComplete="new-password" value={confirm} onChange={(event) => setConfirm(event.target.value)} className="h-8 w-full rounded-md border border-[#dce3ed] px-3 text-[11px] text-[#19315b] outline-none focus:border-[#4a82ed] focus:ring-2 focus:ring-[#dce8ff]" /></div>
        {(!token || error) && <p role="alert" className="break-words text-[10px] text-[#d14343]">{error || 'Reset link is missing or broken'}</p>}
        <button type="submit" disabled={loading || !token} className="flex h-8 w-full items-center justify-center rounded-md bg-[#2868e8] text-[10px] font-semibold text-white shadow-[0_2px_5px_rgba(40,104,232,0.2)] hover:bg-[#1f5dd6] disabled:opacity-70">{loading ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Update password'}</button>
      </form></>}
    </div></section>
  </div></main>
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-white" />}>
      <ResetForm />
    </Suspense>
  )
}
