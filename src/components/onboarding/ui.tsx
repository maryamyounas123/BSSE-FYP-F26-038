'use client'
// Shared building blocks used by every onboarding screen
import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Loader2 } from 'lucide-react'

export const inputCls = 'h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-[13px] text-[#172b4d] outline-none placeholder:text-slate-400 focus:border-[#2868e8] focus:ring-2 focus:ring-blue-100'
export const labelCls = 'mb-1.5 block text-[11px] font-semibold text-[#17305c]'
export const primaryBtn = 'flex items-center justify-center gap-2 rounded-lg bg-[#2868e8] px-4 py-2 text-[12px] font-semibold text-white shadow-sm transition hover:bg-[#1f5dd6] disabled:cursor-not-allowed disabled:opacity-60'

export const TOTAL_STEPS = 4
export const STEP_LABELS = ['Company profile', 'Bring in your data', 'Invite your team', 'Working calendar']

export function Logo({ dark = false }: { dark?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#2868e8] text-[14px] font-bold text-white">P</span>
      <span className={`text-[15px] font-semibold tracking-[-0.02em] ${dark ? 'text-white' : 'text-[#122a55]'}`}>PortfolioIQ</span>
    </div>
  )
}

export function Field({ id, label, children, className = '' }: { id: string; label: string; children: React.ReactNode; className?: string }) {
  return <div className={className}><label htmlFor={id} className={labelCls}>{label}</label>{children}</div>
}

export function Select({ id, value, onChange, options, className = '' }: { id: string; value: string; onChange: (v: string) => void; options: string[]; className?: string }) {
  return (
    <div className="relative">
      <select id={id} value={value} onChange={e => onChange(e.target.value)} className={`${inputCls} cursor-pointer appearance-none pr-8 ${className}`}>
        {options.map(o => <option key={o} value={o}>{o}</option>)}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
    </div>
  )
}

function Stepper({ step }: { step: number }) {
  return (
    <ol className="flex items-center justify-between border-b border-slate-100 pb-5">
      {STEP_LABELS.map((label, i) => {
        const n = i + 1, done = step > n, active = step === n
        return (
          <li key={label} className="flex items-center gap-2">
            <span className={`flex h-[18px] w-[18px] items-center justify-center rounded-full border text-[9px] font-bold transition-colors duration-500 ${done || active ? 'border-[#2868e8] bg-[#2868e8] text-white' : 'border-slate-200 bg-white text-slate-400'}`}>
              {done ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : n}
            </span>
            <span className={`text-[11px] transition-colors duration-500 ${done || active ? 'text-[#2868e8]' : 'text-slate-400'}`}>{label}</span>
          </li>
        )
      })}
    </ol>
  )
}

/** Header + animated progress line + stepper + white card. Wraps screens 2–5. */
export function WizardShell({ step, onSaveAndExit, children }: { step: number; onSaveAndExit: () => void; children: React.ReactNode }) {
  const [progress, setProgress] = useState(0)
  // When `step` changes the bar slides to the new width (CSS transition below)
  useEffect(() => {
    const t = setTimeout(() => setProgress(step * (100 / TOTAL_STEPS)), 60)
    return () => clearTimeout(t)
  }, [step])
  return (
    <main className="min-h-screen bg-[#f7f8fc] text-[#172b4d]">
      <header className="flex items-center justify-between border-b border-slate-100 bg-white px-6 py-4 sm:px-8">
        <Logo />
        <button type="button" onClick={onSaveAndExit} className="text-[12px] font-semibold text-[#2868e8] hover:underline">Save and exit</button>
      </header>
      <div className="mx-auto max-w-[610px] px-4 pb-12 pt-9">
        <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          <span>Step {step} of {TOTAL_STEPS}</span>
          <span className="normal-case">{step * 25}% complete</span>
        </div>
        <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={step * 25}>
          <div className="h-full rounded-full bg-[#2868e8] transition-[width] duration-700 ease-out" style={{ width: `${progress}%` }} />
        </div>
        <section className="mt-5 rounded-2xl border border-slate-100 bg-white p-6 shadow-sm">
          <Stepper step={step} />
          <div key={step} className="step-enter">{children}</div>
        </section>
      </div>
    </main>
  )
}

export function StepHeader({ title, subtitle, buttonLabel = 'Continue', busy, onContinue }: { title: string; subtitle: string; buttonLabel?: string; busy?: boolean; onContinue: () => void }) {
  return (
    <div className="mt-6 flex items-start justify-between gap-4">
      <div>
        <h1 className="text-[22px] font-medium tracking-[-0.02em]">{title}</h1>
        <p className="mt-1 text-[13px] text-slate-500">{subtitle}</p>
      </div>
      <button type="button" disabled={busy} onClick={onContinue} className={`${primaryBtn} shrink-0`}>
        {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}{buttonLabel} <ArrowRight className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

export function StepFooter({ onBack, onSkip }: { onBack?: () => void; onSkip?: () => void }) {
  return (
    <div className="mt-10 flex items-center justify-between">
      {onBack ? <button type="button" onClick={onBack} className="flex items-center gap-1.5 text-[12px] text-slate-600 hover:text-[#2868e8]"><ArrowLeft className="h-3.5 w-3.5" />Back</button> : <span />}
      {onSkip && <button type="button" onClick={onSkip} className="text-[12px] text-slate-500 hover:text-[#2868e8]">Skip for now</button>}
    </div>
  )
}

export const ErrorText = ({ children }: { children: React.ReactNode }) => children ? <p role="alert" className="mt-4 text-[12px] text-[#d14343]">{children}</p> : null
