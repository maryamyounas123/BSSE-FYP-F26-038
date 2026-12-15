'use client'
import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight, Loader2 } from 'lucide-react'
import { onboardingApi } from './api'
import { Field, Logo, Select, inputCls, primaryBtn } from './ui'
import type { Options } from './types'

export function CreateWorkspaceScreen({ options, onCreated }: { options: Options; onCreated: () => void }) {
  const [companyName, setCompanyName] = useState('')
  const [companySize, setCompanySize] = useState(options.defaults.companySize)
  const [country, setCountry] = useState(options.defaults.country)
  const [adminName, setAdminName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError('')
    if (!agreed) return setError('Please agree to the workspace terms.')
    setBusy(true)
    try {
      const created = await onboardingApi.signup({ companyName, name: adminName, email, password })
      await onboardingApi.login(email, password, created.workspaceSlug)
      const teamSize = options.companySizes.find(s => s.label === companySize)?.teamSize
      await onboardingApi.saveSettings({ companySize, country, ...(teamSize ? { teamSize } : {}) })
      onCreated()
    } catch (err) { setError(err instanceof Error ? err.message : 'Something went wrong.') }
    finally { setBusy(false) }
  }

  return (
    <main className="min-h-screen bg-white font-sans text-[#122a55]">
      <div className="flex min-h-screen flex-col md:flex-row">
        <section className="relative min-h-[260px] overflow-hidden bg-[#192f5b] px-8 py-8 text-white md:flex md:w-1/2 md:min-h-screen md:flex-col md:px-12 md:py-9">
          <div aria-hidden className="pointer-events-none absolute -right-[280px] -top-[210px] hidden h-[880px] w-[880px] rounded-full border border-[#284575]/70 md:block" />
          <div aria-hidden className="pointer-events-none absolute -right-[175px] -top-[105px] hidden h-[670px] w-[670px] rounded-full border border-[#284575]/70 md:block" />
          <div aria-hidden className="pointer-events-none absolute -right-[78px] -top-[5px] hidden h-[475px] w-[475px] rounded-full border border-[#284575]/80 md:block" />
          <header className="relative z-10"><Logo dark /></header>
          <div className="relative z-10 mt-12 md:my-auto md:mt-0 md:max-w-[475px]">
            <span className="hidden rounded-full bg-[#294678] px-2.5 py-1 text-[9px] font-semibold uppercase tracking-wide text-[#b8d0f5] md:inline-flex">Create workspace</span>
            <h1 className="mt-0 max-w-[470px] text-[32px] font-medium leading-[1.05] tracking-[-0.04em] md:mt-5 md:text-[44px]">Start with a clear delivery picture.</h1>
            <p className="mt-5 hidden max-w-[400px] text-[14px] leading-[1.5] text-[#a4bce5] md:block">Set up {companyName.trim() || 'your company'}, then bring in sample or Jira data in four short steps.</p>
          </div>
          <div className="relative z-10 mt-16 hidden border-t border-[#2b4672] pt-5 md:mt-auto md:block">
            <div className="grid grid-cols-3 gap-5">
              {[['4 steps', 'Guided setup'], ['5 min', 'Average time'], ['Secure', 'Private workspace']].map(([v, l]) => (
                <div key={l}><div className="text-[16px] font-bold tracking-[-0.03em]">{v}</div><div className="mt-1 text-[10px] text-[#93afe0]">{l}</div></div>
              ))}
            </div>
          </div>
        </section>

        <section className="flex flex-1 items-center justify-center bg-white px-7 py-12 md:w-1/2 md:px-10">
          <div className="w-full max-w-[400px]">
            <Link href="/login" className="inline-flex items-center gap-1.5 text-[12px] text-[#71809a] hover:text-[#2868e8]"><ArrowLeft className="h-3.5 w-3.5" />Back to login</Link>
            <h2 className="mt-7 text-[24px] font-medium tracking-[-0.03em] text-[#102a55]">Create company workspace</h2>
            <p className="mt-1.5 text-[13px] text-[#71809a]">Set up the company and first administrator.</p>
            <form onSubmit={submit} className="mt-6 grid grid-cols-2 gap-x-3 gap-y-3.5">
              <Field id="company" label="Company name"><input id="company" required minLength={2} value={companyName} onChange={e => setCompanyName(e.target.value)} className={inputCls} /></Field>
              <Field id="size" label="Company size"><Select id="size" value={companySize} onChange={setCompanySize} options={options.companySizes.map(s => s.label)} /></Field>
              <Field id="country" label="Country"><Select id="country" value={country} onChange={setCountry} options={options.countries} /></Field>
              <Field id="admin" label="Admin name"><input id="admin" required minLength={2} value={adminName} onChange={e => setAdminName(e.target.value)} className={inputCls} /></Field>
              <Field id="email" label="Admin email" className="col-span-2"><input id="email" type="email" required autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} className={inputCls} /></Field>
              <Field id="password" label="Password" className="col-span-2"><input id="password" type="password" required minLength={12} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} placeholder="Minimum 12 characters" className={inputCls} /></Field>
              <label className="col-span-2 flex cursor-pointer items-center gap-2 text-[11px] text-[#71809a]">
                <input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} className="h-3.5 w-3.5 accent-[#2868e8]" />I agree to the workspace terms
              </label>
              {error && <p role="alert" className="col-span-2 text-[12px] text-[#d14343]">{error}</p>}
              <div className="col-span-2">
                <button type="submit" disabled={busy} className={`${primaryBtn} h-10 px-5`}>
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <>Create workspace <ArrowRight className="h-4 w-4" /></>}
                </button>
              </div>
            </form>
          </div>
        </section>
      </div>
    </main>
  )
}
