import Link from 'next/link'
import { ArrowRight, BarChart3, CalendarDays, ShieldCheck, Users } from 'lucide-react'

const features = [
  { icon: CalendarDays, title: 'Capacity planning', text: 'Plan weekly allocations, review availability, and account for approved leave and holidays.' },
  { icon: Users, title: 'Team visibility', text: 'Keep employee profiles, skills, project assignments, and workspace roles in one place.' },
  { icon: BarChart3, title: 'Delivery insight', text: 'See utilization, overload alerts, forecasts, and project-level reporting from saved data.' },
  { icon: ShieldCheck, title: 'Separate workspaces', text: 'Keep each company’s people, projects, settings, and audit history within its own workspace.' },
]

export default function LandingPage() {
  return (
    <main className="min-h-screen bg-white font-sans text-[#102a55]">
      <header className="mx-auto flex max-w-[1180px] items-center justify-between px-6 py-5 md:px-10">
        <Link href="/" className="flex items-center gap-2.5"><span className="grid size-8 place-items-center rounded-lg bg-[#2868e8] text-sm font-bold text-white">P</span><span className="text-[15px] font-semibold tracking-[-.02em]">PortfolioIQ</span></Link>
        <nav className="flex items-center gap-3"><Link href="/login" className="rounded-lg px-4 py-2 text-[12px] font-semibold text-[#3b4f70] hover:bg-[#f4f7fc]">Sign in</Link><Link href="/onboarding" className="rounded-lg bg-[#2868e8] px-4 py-2 text-[12px] font-semibold text-white hover:bg-[#1f5dd6]">Create workspace</Link></nav>
      </header>

      <section className="relative isolate overflow-hidden bg-[#192f5b] px-6 py-20 text-white md:px-10 md:py-28">
        <div aria-hidden className="pointer-events-none absolute -right-40 -top-56 -z-10 size-[760px] rounded-full border border-[#36517d]/60" />
        <div aria-hidden className="pointer-events-none absolute -right-24 -top-40 -z-10 size-[600px] rounded-full border border-[#36517d]/60" />
        <div className="mx-auto max-w-[1120px]">
          <span className="inline-flex rounded-full bg-[#294678] px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[.12em] text-[#c4d5f1]">Portfolio and capacity management</span>
          <h1 className="mt-7 max-w-[760px] text-[42px] font-medium leading-[1.03] tracking-[-.05em] md:text-[64px]">Plan the work.<br />Protect the team.<br /><span className="text-[#93b7f8]">Deliver with clarity.</span></h1>
          <p className="mt-6 max-w-[560px] text-[14px] leading-7 text-[#b8c9e5]">PortfolioIQ brings project planning, weekly capacity, employee availability, leave management, and delivery reporting into one company workspace.</p>
          <div className="mt-9 flex flex-wrap gap-3"><Link href="/onboarding" className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#2868e8] px-5 text-[12px] font-semibold text-white hover:bg-[#1f5dd6]">Create your workspace <ArrowRight className="size-4" /></Link><Link href="/login" className="inline-flex h-11 items-center rounded-lg border border-[#506891] px-5 text-[12px] font-semibold text-white hover:bg-[#243f6c]">Sign in</Link></div>
        </div>
      </section>

      <section className="mx-auto max-w-[1120px] px-6 py-16 md:px-10 md:py-20">
        <div className="max-w-[600px]"><p className="text-[10px] font-bold uppercase tracking-[.14em] text-[#2868e8]">One connected view</p><h2 className="mt-3 text-[28px] font-semibold tracking-[-.04em] md:text-[36px]">From team capacity to portfolio decisions</h2><p className="mt-3 text-[13px] leading-6 text-[#71809a]">Replace disconnected spreadsheets with live, tenant-scoped information that connects planned work to people and projects.</p></div>
        <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">{features.map(({ icon: Icon, title, text }) => <article key={title} className="rounded-xl border border-[#e8edf4] bg-white p-5"><span className="grid size-9 place-items-center rounded-lg bg-[#edf4ff] text-[#2868e8]"><Icon className="size-4" /></span><h3 className="mt-4 text-[14px] font-semibold">{title}</h3><p className="mt-2 text-[11px] leading-5 text-[#71809a]">{text}</p></article>)}</div>
      </section>

      <footer className="border-t border-[#e8edf4] px-6 py-7 text-center text-[10px] text-[#8290a5]">PortfolioIQ · Project portfolio and capacity management</footer>
    </main>
  )
}
