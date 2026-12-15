'use client'

import Link from 'next/link'
import { useEffect } from 'react'
import { X } from 'lucide-react'
import { formatDate } from '@/lib/people-data'
import { formatDays, leaveTypeLabel, type LeaveRequest } from '@/lib/leave-data'
import { cn } from '@/lib/utils'
import { statusPillCls } from '@/components/leave/status'

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-t border-[#e8edf4] py-2.5 first:border-t-0 first:pt-0">
      <dt className="text-[11px] text-[#71809a]">{label}</dt>
      <dd className="text-right text-[11px] font-medium text-[#102a55]">{children}</dd>
    </div>
  )
}

export function LeaveDetailModal({
  request,
  busy,
  canManage,
  canWithdraw,
  onClose,
  onWithdraw,
  onApprove,
  onReject,
}: {
  request: LeaveRequest
  busy: boolean
  canManage: boolean
  canWithdraw: boolean
  onClose: () => void
  onWithdraw: () => void
  onApprove: () => void
  onReject: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <button type="button" aria-label="Close dialog" className="absolute inset-0 bg-[#102a55]/35" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-detail-title"
        className="relative w-full max-w-[420px] rounded-2xl border border-[#e8edf4] bg-white p-6 shadow-[0_24px_60px_rgba(16,42,85,.2)]"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-block rounded-full bg-[#edf4ff] px-2 py-1 text-[8px] font-bold uppercase tracking-[.06em] text-[#2868e8]">
              Leave request
            </span>
            <h2 id="leave-detail-title" className="mt-3 text-[18px] font-medium tracking-[-.02em] text-[#102a55]">
              {request.employeeName}
            </h2>
            <p className="mt-1 text-[11px] text-[#71809a]">{request.role} · {request.team} team</p>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="grid size-9 shrink-0 place-items-center rounded-lg border border-[#e8edf4] hover:bg-[#f5f7fb]"
          >
            <X className="size-4 text-[#3b4f70]" />
          </button>
        </div>

        <dl className="mt-5">
          <Row label="Status">
            <span className={cn('rounded-full px-2 py-1 text-[9px] font-semibold', statusPillCls[request.status])}>
              {request.status}
            </span>
          </Row>
          <Row label="Type">{leaveTypeLabel[request.type]}</Row>
          <Row label="Dates">
            {request.from === request.to
              ? formatDate(request.from)
              : `${formatDate(request.from)} – ${formatDate(request.to)}`}
          </Row>
          <Row label="Duration">{request.duration}</Row>
          <Row label="Leave days">{formatDays(request.days)}</Row>
          <Row label="Requested on">{request.requestedOn ? formatDate(request.requestedOn) : '—'}</Row>
          <Row label="Reason">{request.reason || '—'}</Row>
        </dl>

        <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#e8edf4] pt-5">
          <Link
            href={`/people/${encodeURIComponent(request.employeeId)}`}
            className="text-[11px] font-medium text-[#2868e8] hover:underline"
          >
            View profile
          </Link>
          <div className="flex gap-2">
            {request.status === 'Pending' && canWithdraw && (
              <button
                type="button"
                disabled={busy}
                onClick={onWithdraw}
                className="inline-flex h-9 items-center rounded-lg border border-[#f3c9ce] bg-white px-3 text-[12px] font-medium text-[#ea5263] hover:bg-[#fff0f1] disabled:opacity-50"
              >
                Withdraw
              </button>
            )}
            {request.status === 'Pending' && canManage && (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onReject}
                  className="inline-flex h-9 items-center rounded-lg border border-[#f3c9ce] bg-white px-4 text-[12px] font-medium text-[#ea5263] hover:bg-[#fff0f1] disabled:opacity-50"
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={onApprove}
                  className="inline-flex h-9 items-center rounded-lg bg-[#2868e8] px-4 text-[12px] font-medium text-white hover:bg-[#225fe2] disabled:opacity-50"
                >
                  Approve
                </button>
              </>
            )}
            {(request.status !== 'Pending' || (!canManage && !canWithdraw)) && (
              <button
                type="button"
                onClick={onClose}
                className="inline-flex h-9 items-center rounded-lg border border-[#e6ebf2] bg-white px-4 text-[12px] font-medium text-[#102a55] hover:bg-[#f5f7fb]"
              >
                Close
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
