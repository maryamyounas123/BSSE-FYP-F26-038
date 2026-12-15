'use client'

import { useEffect, useRef, useState } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { formatDate, type LeaveDuration, type LeaveType } from '@/lib/people-data'
import {
  createLeave,
  findOverlap,
  leaveDurations,
  leaveTypeLabel,
  leaveTypes,
  todayISO,
  validateNewLeave,
  type LeaveRequest,
} from '@/lib/leave-data'
import { cn } from '@/lib/utils'

const fieldCls =
  'h-10 w-full rounded-lg border border-[#dce3ed] bg-white px-3 text-[12px] text-[#19315b] outline-none transition-colors placeholder:text-[#a7b1c1] focus:border-[#4a82ed] focus:ring-2 focus:ring-[#dce8ff]'
const labelCls = 'mb-1.5 block text-[11px] font-medium text-[#3b4f70]'

function DateField({
  id,
  value,
  onChange,
  invalid,
}: {
  id: string
  value: string
  onChange: (v: string) => void
  invalid?: boolean
}) {
  const ref = useRef<HTMLInputElement>(null)
  return (
    <div className="relative">
      <div
        className={cn(
          fieldCls,
          'flex items-center',
          invalid && 'border-[#ea5263] focus-within:border-[#ea5263]',
        )}
        aria-hidden="true"
      >
        {value ? formatDate(value) : <span className="text-[#a7b1c1]">Select date</span>}
      </div>
      <input
        ref={ref}
        id={id}
        type="date"
        value={value}
        required
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
        onClick={() => {
          try {
            ref.current?.showPicker?.()
          } catch {
            /* picker already open or unsupported */
          }
        }}
        className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
      />
    </div>
  )
}

function SelectField({
  id,
  value,
  onChange,
  invalid,
  children,
}: {
  id: string
  value: string
  onChange: (v: string) => void
  invalid?: boolean
  children: React.ReactNode
}) {
  return (
    <div className="relative">
      <select
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={invalid || undefined}
        className={cn(fieldCls, 'appearance-none pr-8', invalid && 'border-[#ea5263]')}
      >
        {children}
      </select>
      <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-3.5 -translate-y-1/2 text-[#71809a]" />
    </div>
  )
}

type Errors = Partial<Record<'from' | 'to' | 'form', string>>

export function AddLeaveModal({
  employeeName,
  existing,
  onClose,
  onCreated,
}: {
  employeeName: string
  existing: LeaveRequest[]
  onClose: () => void
  onCreated: (from: string) => void | Promise<void>
}) {
  const [today] = useState(todayISO)
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(today)
  const [type, setType] = useState<LeaveType>('Annual')
  const [duration, setDuration] = useState<LeaveDuration>('Full day')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Errors>({})
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !saving && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  function changeFrom(v: string) {
    setFrom(v)
    if (v && to && to < v) setTo(v)
    setErrors((e) => ({ ...e, from: undefined, to: undefined, form: undefined }))
  }

  async function submit(ev: React.FormEvent) {
    ev.preventDefault()
    const next: Errors = {}
    if (!from) next.from = 'Start date is required.'
    if (!to) next.to = 'End date is required.'
    if (from && to && to < from) next.to = 'End date cannot be earlier than start date.'

    if (Object.keys(next).length === 0) {
      const input = { type, from, to, duration, reason }
      const invalid = validateNewLeave(input)
      if (invalid) next.form = invalid
      else {
        const clash = findOverlap(existing, from, to)
        if (clash) {
          next.form = `This overlaps an existing ${clash.status.toLowerCase()} leave (${formatDate(clash.from)} – ${formatDate(clash.to)}).`
        }
      }
    }
    setErrors(next)
    if (Object.keys(next).length > 0) return

    setSaving(true)
    try {
      await createLeave({ type, from, to, duration, reason })
      await onCreated(from)
    } catch (err) {
      setErrors({ form: err instanceof Error ? err.message : 'Could not submit leave. Please try again.' })
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button
        type="button"
        aria-label="Close dialog"
        className="absolute inset-0 bg-[#102a55]/35 backdrop-blur-[1px]"
        onClick={() => !saving && onClose()}
      />
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="add-leave-title"
        onSubmit={submit}
        noValidate
        className="relative max-h-[92vh] w-full max-w-[440px] overflow-y-auto rounded-2xl border border-[#e8edf4] bg-white p-6 shadow-[0_24px_60px_rgba(16,42,85,.2)]"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-block rounded-full bg-[#edf4ff] px-2 py-1 text-[8px] font-bold uppercase tracking-[.06em] text-[#2868e8]">
              Leave request
            </span>
            <h2 id="add-leave-title" className="mt-3 text-[20px] font-medium tracking-[-.02em] text-[#102a55]">
              Request leave
            </h2>
            <p className="mt-1.5 text-[12px] text-[#71809a]">Submitting as {employeeName}.</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            disabled={saving}
            className="grid size-9 shrink-0 place-items-center rounded-lg border border-[#e8edf4] hover:bg-[#f5f7fb]"
          >
            <X className="size-4 text-[#3b4f70]" />
          </button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4">
          <div>
            <label htmlFor="leave-start" className={labelCls}>Start date</label>
            <DateField id="leave-start" value={from} invalid={!!errors.from} onChange={changeFrom} />
            {errors.from && <p className="mt-1 text-[10px] text-[#ea5263]">{errors.from}</p>}
          </div>
          <div>
            <label htmlFor="leave-end" className={labelCls}>End date</label>
            <DateField
              id="leave-end"
              value={to}
              invalid={!!errors.to}
              onChange={(v) => {
                setTo(v)
                setErrors((e) => ({ ...e, to: undefined, form: undefined }))
              }}
            />
            {errors.to && <p className="mt-1 text-[10px] text-[#ea5263]">{errors.to}</p>}
          </div>
          <div>
            <label htmlFor="leave-type" className={labelCls}>Type</label>
            <SelectField id="leave-type" value={type} onChange={(v) => setType(v as LeaveType)}>
              {leaveTypes.map((t) => <option key={t} value={t}>{leaveTypeLabel[t]}</option>)}
            </SelectField>
          </div>
          <div>
            <label htmlFor="leave-duration" className={labelCls}>Duration</label>
            <SelectField id="leave-duration" value={duration} onChange={(v) => setDuration(v as LeaveDuration)}>
              {leaveDurations.map((d) => <option key={d} value={d}>{d}</option>)}
            </SelectField>
          </div>
        </div>

        <div className="mt-4">
          <label htmlFor="leave-reason" className={labelCls}>
            Reason <span className="font-normal text-[#8290a5]">(optional)</span>
          </label>
          <textarea
            id="leave-reason"
            value={reason}
            maxLength={300}
            rows={2}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Add a short note for the approver"
            className={cn(fieldCls, 'h-auto resize-none py-2.5')}
          />
        </div>

        {errors.form && (
          <p role="alert" className="mt-4 rounded-lg bg-[#fff0f1] px-3 py-2 text-[11px] text-[#ea5263]">
            {errors.form}
          </p>
        )}

        <div className="mt-5 flex justify-end gap-2.5 border-t border-[#e8edf4] pt-5">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex h-9 items-center rounded-lg border border-[#e6ebf2] bg-white px-4 text-[12px] font-medium text-[#102a55] hover:bg-[#f5f7fb] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex h-9 items-center rounded-lg bg-[#2868e8] px-4 text-[12px] font-medium text-white hover:bg-[#225fe2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dce8ff] disabled:opacity-60"
          >
            {saving ? 'Submitting…' : 'Submit request'}
          </button>
        </div>
      </form>
    </div>
  )
}
