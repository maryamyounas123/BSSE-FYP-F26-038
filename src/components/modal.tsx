'use client'

import { useEffect, type ReactNode } from 'react'
import { CheckCircle2, X } from 'lucide-react'

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-[440px]',
}: {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  children: ReactNode
  footer?: ReactNode
  width?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-4">
      <button aria-label="Close dialog" className="absolute inset-0 bg-[#102a55]/35" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative w-full ${width} max-h-[90vh] overflow-y-auto rounded-t-xl border border-[#e8edf4] bg-white shadow-[0_20px_50px_rgba(16,42,85,.18)] sm:rounded-xl`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-[#e8edf4] px-5 py-4">
          <div>
            <h2 className="text-[13px] font-medium text-[#102a55]">{title}</h2>
            {description && <p className="mt-1 text-[10px] text-[#71809a]">{description}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="grid size-6 place-items-center rounded-md hover:bg-[#f5f7fb]">
            <X className="size-3.5 text-[#71809a]" />
          </button>
        </div>
        <div className="px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-[#e8edf4] px-5 py-3">{footer}</div>}
      </div>
    </div>
  )
}

export function Toast({ message, onClose }: { message: string | null; onClose: () => void }) {
  useEffect(() => {
    if (!message) return
    const t = setTimeout(onClose, 3000)
    return () => clearTimeout(t)
  }, [message, onClose])

  if (!message) return null
  return (
    <div role="status" className="fixed bottom-5 right-5 z-[60] flex items-center gap-2 rounded-lg border border-[#e8edf4] bg-white px-4 py-3 text-[11px] font-medium text-[#102a55] shadow-[0_10px_30px_rgba(16,42,85,.15)]">
      <CheckCircle2 className="size-4 text-[#11a875]" />
      {message}
    </div>
  )
}

export const inputCls =
  'h-8 w-full rounded-md border border-[#dce3ed] bg-white px-3 text-[11px] text-[#19315b] outline-none placeholder:text-[#a7b1c1] focus:border-[#4a82ed] focus:ring-2 focus:ring-[#dce8ff]'
export const labelCls = 'mb-1 block text-[10px] font-semibold text-[#3b4f70]'
export const primaryBtn =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-md bg-[#2868e8] px-4 text-[11px] font-medium text-white transition-colors hover:bg-[#225fe2] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dce8ff] disabled:opacity-50'
export const secondaryBtn =
  'inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[#e6ebf2] bg-white px-4 text-[11px] font-medium text-[#102a55] transition-colors hover:bg-[#f5f7fb] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#dce8ff]'
export const cardCls = 'rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]'
