'use client'

import { Suspense, useEffect, useState } from 'react'
import { ArrowRight, Loader2 } from 'lucide-react'
import Link from 'next/link'
import Image from 'next/image'
import { useRouter, useSearchParams } from 'next/navigation'
import { WORKSPACE_ROLES } from '@/lib/roles'

const ROLE_OPTIONS = WORKSPACE_ROLES
type RoleOption = string

type WorkspaceBrand = { name: string; slug: string; activeProjects: number; teamMembers: number; utilization: number | null; planConfidence: string; logoUrl: string | null; industry: string | null; companyDescription: string | null; customRoles: string[] }

function Logo({ brand, logoUrl }: { brand: string; logoUrl?: string | null }) {
  return (
    <div className="flex items-center gap-2.5">
      {logoUrl ? <Image src={logoUrl} alt="" width={28} height={28} unoptimized className="h-7 w-7 rounded-md bg-white object-contain p-0.5" /> : <span className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#2868e8] text-[13px] font-bold text-white">{brand.slice(0, 1).toUpperCase()}</span>}
      <span className="text-[15px] font-semibold tracking-[-0.02em] text-white">{brand}</span>
    </div>
  )
}

function FieldLabel({ children, htmlFor }: { children: React.ReactNode; htmlFor: string }) {
  return <label htmlFor={htmlFor} className="mb-1.5 block text-[11px] font-medium text-[#17305c]">{children}</label>
}

const inputClass =
  'h-8 w-full rounded-md border border-[#dce3ed] px-3 text-[11px] text-[#19315b] outline-none placeholder:text-[#a7b1c1] focus:border-[#4a82ed] focus:ring-2 focus:ring-[#dce8ff]'

function LoginPage() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [rememberMe, setRememberMe] = useState(true)
  const [role, setRole] = useState<RoleOption>('Portfolio Manager')
  const [roleOptions, setRoleOptions] = useState<string[]>([...ROLE_OPTIONS])
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const signupSucceeded = searchParams.get('signup') === 'success' || searchParams.get('invited') === 'success'
  const workspaceSlug = searchParams.get('workspace') ?? ''
  const [workspace, setWorkspace] = useState<WorkspaceBrand | null>(null)
  const [workspaceLoading, setWorkspaceLoading] = useState(Boolean(workspaceSlug))
  const [workspaceError, setWorkspaceError] = useState('')

  useEffect(() => {
    let active = true
    if (!workspaceSlug) return () => { active = false }
    fetch(`/api/workspace/resolve?slug=${encodeURIComponent(workspaceSlug)}`)
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok) throw new Error(body.message || 'Workspace not found.')
        if (active) { setWorkspace(body.workspace); const options = [...ROLE_OPTIONS, ...(body.workspace.customRoles ?? [])]; setRoleOptions(options); if (!options.includes(role)) setRole(options[0] ?? 'Portfolio Manager') }
      })
      .catch((error: unknown) => { if (active) setWorkspaceError(error instanceof Error ? error.message : 'Workspace not found.') })
      .finally(() => { if (active) setWorkspaceLoading(false) })
    return () => { active = false }
  }, [workspaceSlug])
  const activeWorkspace = workspaceSlug && workspace?.slug === workspaceSlug ? workspace : null
  const activeWorkspaceLoading = Boolean(workspaceSlug && workspaceLoading)
  const activeWorkspaceError = workspaceSlug ? workspaceError : ''
  const brand = activeWorkspace?.name ?? 'PortfolioIQ'

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!email.trim() || !password.trim()) {
      setError('Please enter your email and password.')
      return
    }
    setError('')
    setLoading(true)
    try {
      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, role, rememberMe, ...(workspaceSlug ? { workspaceSlug } : {}) }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.message || 'Unable to sign in.')
      router.replace('/dashboard')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.')
      setLoading(false)
    }
  }

  return (
    <main className="min-h-screen bg-white font-sans text-[#122a55]">
      <div className="flex min-h-screen flex-col md:flex-row">
        <section className="relative min-h-[292px] overflow-hidden bg-[#192f5b] px-8 py-8 text-white md:flex md:w-1/2 md:min-h-screen md:flex-col md:px-12 md:py-9 lg:px-12">
          <div aria-hidden="true" className="pointer-events-none absolute -right-[280px] -top-[210px] hidden h-[880px] w-[880px] rounded-full border border-[#284575]/70 md:block" />
          <div aria-hidden="true" className="pointer-events-none absolute -right-[175px] -top-[105px] hidden h-[670px] w-[670px] rounded-full border border-[#284575]/70 md:block" />
          <div aria-hidden="true" className="pointer-events-none absolute -right-[78px] -top-[5px] hidden h-[475px] w-[475px] rounded-full border border-[#284575]/80 md:block" />
          <header className="relative z-10"><Logo brand={brand} logoUrl={activeWorkspace?.logoUrl} /></header>
          <div className="relative z-10 mt-12 md:my-auto md:mt-0 md:max-w-[475px] lg:max-w-[500px]">
            <span className="hidden rounded-full bg-[#294678] px-2.5 py-1 text-[9px] font-medium tracking-[-0.01em] text-[#b8d0f5] md:inline-flex">{activeWorkspace?.industry || 'Delivery intelligence'}</span>
            <h1 className="mt-0 max-w-[470px] text-[32px] font-medium leading-[1.03] tracking-[-0.045em] md:mt-5 md:text-[40px] lg:text-[42px]">Build confidently.<br />Deliver predictably.</h1>
            <p className="mt-5 hidden max-w-[400px] text-[13px] leading-[1.5] text-[#a4bce5] md:block">{activeWorkspace?.companyDescription || 'Portfolio visibility for teams that need clear answers, not more admin.'}</p>
          </div>
          <div className="relative z-10 mt-16 hidden border-t border-[#2b4672] pt-5 md:mt-auto md:block md:pt-5">
            <div className="grid grid-cols-3 gap-5">
              {(activeWorkspace ? [[String(activeWorkspace.activeProjects), 'Active projects'], [String(activeWorkspace.teamMembers), 'Team members'], [activeWorkspace.planConfidence, 'Plan confidence']] : [['—', 'Active projects'], ['—', 'Team members'], ['—', 'Plan confidence']]).map(([value, label]) => (
                <div key={label}>
                  <div className="text-[16px] font-bold tracking-[-0.03em]">{value}</div>
                  <div className="mt-1 text-[9px] text-[#93afe0]">{label}</div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="flex flex-1 items-center justify-center bg-white px-7 py-12 md:w-1/2 md:px-10 lg:px-14">
          <div className="w-full max-w-[300px] sm:max-w-[360px]">
            <div className="mb-4 inline-flex rounded-full bg-[#eef5ff] px-2.5 py-1 text-[9px] font-semibold text-[#2b6ee9]">{brand}</div>
            <h2 className="text-[24px] font-medium tracking-[-0.04em] text-[#102a55]">Welcome back</h2>
            <p className="mt-1.5 text-[12px] text-[#71809a]">Sign in to {activeWorkspace ? `${activeWorkspace.name}’s workspace` : "your company’s workspace"}.</p>

            <form onSubmit={handleSubmit} className="mt-6 space-y-3.5" noValidate>
              <div>
                <FieldLabel htmlFor="email">Work email</FieldLabel>
                <input id="email" type="email" required autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@nexora.pk" className={inputClass} />
              </div>

              <div>
                <FieldLabel htmlFor="password">Password</FieldLabel>
                <input id="password" type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" className={inputClass} />
              </div>

              <div className="flex items-center justify-between">
                <label htmlFor="remember" className="flex cursor-pointer items-center gap-1.5 text-[9px] text-[#71809a]">
                  <input id="remember" type="checkbox" checked={rememberMe} onChange={(e) => setRememberMe(e.target.checked)} className="h-3 w-3 accent-[#2868e8]" />
                  Remember me
                </label>
                <Link href="/forgot-password" className="text-[9px] font-medium text-[#2868e8] hover:underline">Forgot password?</Link>
              </div>

              <div>
                <FieldLabel htmlFor="role">Preview as</FieldLabel>
                <select id="role" value={role} onChange={(e) => setRole(e.target.value as RoleOption)} className={inputClass} style={{ backgroundColor: '#ffffff', color: '#19315b' }}>
                  {roleOptions.map((option) => <option key={option} value={option} style={{ backgroundColor: '#ffffff', color: '#19315b' }}>{option}</option>)}
                </select>
              </div>

              {signupSucceeded && <p role="status" className="text-[10px] text-[#13744e]">Your account is ready. Please sign in.</p>}
              {activeWorkspaceLoading && <p className="text-[10px] text-[#71809a]">Loading workspace…</p>}
              {activeWorkspaceError && <p role="alert" className="text-[10px] text-[#d14343]">{activeWorkspaceError}</p>}
              {error && <p role="alert" className="text-[10px] text-[#d14343]">{error}</p>}

              <button type="submit" disabled={loading || activeWorkspaceLoading || Boolean(activeWorkspaceError)} className="flex h-8 w-full items-center justify-center gap-1.5 rounded-md bg-[#2868e8] text-[10px] font-semibold text-white shadow-[0_2px_5px_rgba(40,104,232,0.2)] transition hover:bg-[#1f5dd6] disabled:cursor-not-allowed disabled:opacity-70">
                {loading ? <Loader2 className="h-3 w-3 animate-spin" /> : <>Sign in <ArrowRight className="h-3 w-3" /></>}
              </button>
            </form>

            <p className="mt-5 text-center text-[9px] text-[#71809a]">
              Need a workspace? <Link href="/onboarding" className="font-medium text-[#2868e8] hover:underline">Create workspace</Link>
            </p>
          </div>
        </section>
      </div>
    </main>
  )
}

export default function Page() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-white" />}>
      <LoginPage />
    </Suspense>
  )
}