'use client'

import { useState, type FormEvent, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { businessValueOptions, urgencyOptions } from '@/lib/demand-request-store'

const inputClass =
  'h-8 w-full rounded-md border border-[#dce3ed] bg-white px-2.5 text-[10px] text-[#19315b] outline-none placeholder:text-[#a7b1c1] focus:border-[#4a82ed] focus:ring-2 focus:ring-[#dce8ff]'

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-[10px] font-semibold text-[#102a55]">
        {label}
      </label>
      {children}
    </div>
  )
}

function SelectField({
  id,
  value,
  onChange,
  options,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  options: { value: string }[]
}) {
  return (
    <div className="relative">
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={`${inputClass} appearance-none pr-8`}>
        {options.map((option) => (
          <option key={option.value}>{option.value}</option>
        ))}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-[#3b4f70]" />
    </div>
  )
}

export default function NewDemandRequestPage() {
  const router = useRouter()
  const [form, setForm] = useState({
    title: '',
    outcome: '',
    business_value: businessValueOptions[0].value,
    urgency: urgencyOptions[1].value,
    skills: '',
    target_start: '',
    target_end: '',
    budget_cap: '',
  })
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const update = (key: keyof typeof form) => (value: string) => setForm((prev) => ({ ...prev, [key]: value }))

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError(null)
    const budget = form.budget_cap.trim() ? Number(form.budget_cap) : null
    if (budget !== null && (!Number.isFinite(budget) || budget < 0)) {
      setError('Enter a valid non-negative budget cap.')
      return
    }
    setSubmitting(true)
    try {
      const response = await fetch('/api/requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          target_start: form.target_start || null,
          target_end: form.target_end || null,
          budget_cap: budget,
        }),
      })
      const data = await response.json()
      if (!response.ok || !data.success) throw new Error(data.message || 'Could not submit request.')
      router.push(`/requests/${data.request.id}`)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not submit request.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <AppShell active="Requests">
      <form onSubmit={handleSubmit} className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[22px]">New demand request</h1>
            <p className="mt-1 text-[11px] text-[#71809a]">Capture the essentials so this work can be assessed and prioritised.</p>
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex h-8 items-center justify-center self-start rounded-md bg-[#2868e8] px-3.5 text-[10px] font-semibold text-white shadow-[0_2px_5px_rgba(40,104,232,0.2)] hover:bg-[#1f5dd6] disabled:opacity-70"
          >
            {submitting ? 'Submitting...' : 'Submit request'}
          </button>
        </div>

        <section className="mt-6 flex flex-col gap-4 rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
          {error && <p role="alert" className="rounded-md bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">{error}</p>}
          <Field id="title" label="Request title">
            <input id="title" required value={form.title} onChange={(e) => update('title')(e.target.value)} className={inputClass} />
          </Field>

          <Field id="outcome" label="What outcome is needed?">
            <textarea
              id="outcome"
              required
              rows={4}
              value={form.outcome}
              onChange={(e) => update('outcome')(e.target.value)}
              className={`${inputClass} h-auto min-h-[70px] resize-y py-2 leading-relaxed`}
            />
          </Field>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field id="business_value" label="Business value">
              <SelectField id="business_value" value={form.business_value} onChange={update('business_value')} options={businessValueOptions} />
            </Field>
            <Field id="urgency" label="Urgency">
              <SelectField id="urgency" value={form.urgency} onChange={update('urgency')} options={urgencyOptions} />
            </Field>
            <Field id="skills" label="Skills needed">
              <input id="skills" value={form.skills} onChange={(e) => update('skills')(e.target.value)} className={inputClass} />
            </Field>
            <Field id="target_start" label="Target start">
              <input id="target_start" type="date" value={form.target_start} onChange={(e) => update('target_start')(e.target.value)} className={inputClass} />
            </Field>
            <Field id="target_end" label="Target end">
              <input id="target_end" type="date" value={form.target_end} min={form.target_start || undefined} onChange={(e) => update('target_end')(e.target.value)} className={inputClass} />
            </Field>
            <Field id="budget_cap" label="Budget cap (Rs)">
              <input id="budget_cap" type="number" min="0" step="0.01" value={form.budget_cap} onChange={(e) => update('budget_cap')(e.target.value)} className={inputClass} />
            </Field>
          </div>
        </section>
      </form>
    </AppShell>
  )
}
