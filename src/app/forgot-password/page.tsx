'use client'

import { useState } from 'react'
import { ArrowLeft, Check, Loader2 } from 'lucide-react'
import { useRouter } from 'next/navigation'

function Logo() {
  return <div className="flex items-center gap-2.5"><span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#2868e8] text-[13px] font-bold text-white">P</span><span className="text-[15px] font-semibold tracking-[-0.02em] text-white">PortfolioIQ</span></div>
}

export default function ForgotPasswordPage() {
  const router = useRouter()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!email.trim()) return
    setError('')
    setLoading(true)
    try {
      const response = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.message || 'Unable to send reset link')
      if (body.devError) {
        setError(`Email could not be sent: ${body.devError}`)
        return
      }
      setSent(true)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Unable to send reset link')
    } finally {
      setLoading(false)
    }
  }

  return <main className="min-h-screen bg-white font-sans text-[#122a55]"><div className="flex min-h-screen flex-col md:flex-row">
    <section className="relative min-h-[300px] overflow-hidden bg-[#192f5b] px-8 py-8 text-white md:flex md:w-1/2 md:min-h-screen md:flex-col md:px-12 md:py-9">
      <div aria-hidden="true" className="pointer-events-none absolute -right-[280px] -top-[210px] hidden h-[880px] w-[880px] rounded-full border border-[#284575]/70 md:block" /><div aria-hidden="true" className="pointer-events-none absolute -right-[175px] -top-[105px] hidden h-[670px] w-[670px] rounded-full border border-[#284575]/70 md:block" /><div aria-hidden="true" className="pointer-events-none absolute -right-[78px] -top-[5px] hidden h-[475px] w-[475px] rounded-full border border-[#284575]/80 md:block" />
      <header className="relative z-10"><Logo /></header>
      <div className="relative z-10 mt-12 md:my-auto md:mt-0 md:max-w-[470px]"><span className="inline-flex rounded-full bg-[#294678] px-2.5 py-1 text-[8px] font-bold uppercase text-[#b8d0f5]">Account access</span><h1 className="mt-5 text-[38px] font-medium leading-[1.04] tracking-[-0.045em] md:text-[40px]">Get safely back to<br className="hidden md:block" /> your portfolio.</h1><p className="mt-5 max-w-[405px] text-[13px] leading-[1.5] text-[#a4bce5]">We will send a secure reset link to your account email address.</p></div>
    </section>
    <section className="flex flex-1 items-center justify-center bg-white px-7 py-10 md:w-1/2 md:px-10 lg:px-14"><div className="w-full max-w-[300px] sm:max-w-[360px]">
      <button type="button" onClick={() => router.push('/')} className="mb-6 flex items-center gap-1 text-[10px] text-[#71809a] hover:text-[#2868e8]"><ArrowLeft className="h-3 w-3" />Back to login</button>
      {sent ? <div className="text-center"><div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#e8fbf2]"><Check className="h-4 w-4 text-[#00a86b]" strokeWidth={2.5} /></div><h2 className="mt-4 text-[12px] font-medium text-[#102a55]">Check your email</h2><p className="mx-auto mt-1 max-w-[300px] text-[11px] leading-[1.45] text-[#102a55]">If {email} is registered, a reset link has been sent. It expires in 30 minutes.</p><button type="button" onClick={() => router.push('/')} className="mt-4 flex h-8 w-full items-center justify-center rounded-md bg-[#2868e8] text-[10px] font-semibold text-white shadow-[0_2px_5px_rgba(40,104,232,0.2)] hover:bg-[#1f5dd6]">Back to login</button><p className="mt-4 text-[10px] text-[#71809a]">Didn&apos;t receive it? <button type="button" onClick={() => { setSent(false); setError('') }} className="font-medium text-[#2868e8] hover:underline">Send again</button></p></div> : <><h2 className="text-[13px] font-medium text-[#102a55]">Reset password</h2><p className="mt-3 text-[11px] text-[#102a55]">Enter your work email to receive a secure reset link.</p><form onSubmit={handleSubmit} className="mt-4"><label htmlFor="reset-email" className="mb-1.5 block text-[10px] font-medium text-[#17305c]">Work email</label><input id="reset-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="h-8 w-full rounded-md border border-[#dce3ed] px-3 text-[11px] text-[#19315b] outline-none focus:border-[#4a82ed] focus:ring-2 focus:ring-[#dce8ff]" />{error && <p role="alert" className="mt-2 break-words text-[10px] text-[#d14343]">{error}</p>}<button type="submit" disabled={loading} className="mt-3 flex h-8 w-full items-center justify-center rounded-md bg-[#2868e8] text-[10px] font-semibold text-white shadow-[0_2px_5px_rgba(40,104,232,0.2)] hover:bg-[#1f5dd6] disabled:opacity-70">{loading ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Send reset link'}</button></form></>}
    </div></section>
  </div></main>
}
