import type { LeaveStatus } from '@/lib/people-data'

/** Same palette as the Leave history badges on the Employee Profile. */
export const statusPillCls: Record<LeaveStatus, string> = {
  Approved: 'bg-[#e7f7f1] text-[#0e8a60]',
  Pending: 'bg-[#fff4e0] text-[#b36b00]',
  Rejected: 'bg-[#fff0f1] text-[#ea5263]',
}
