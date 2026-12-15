'use client'

import { cardCls } from '@/components/modal'
import { cn } from '@/lib/utils'
import { formatDay, utilisationPct, utilisationTone, weekStarts, type UtilisationTone } from '@/lib/people-data'

export const toneBar: Record<UtilisationTone, string> = {
  green: 'bg-[#11a875]',
  amber: 'bg-[#e08a00]',
  red: 'bg-[#ea5263]',
}

export const tonePill: Record<UtilisationTone, string> = {
  green: 'bg-[#e7f7f1] text-[#0e8a60]',
  amber: 'bg-[#fff4e0] text-[#b36b00]',
  red: 'bg-[#fff0f1] text-[#ea5263]',
}

const toneLabel: Record<UtilisationTone, string> = {
  green: 'Healthy',
  amber: 'Near capacity',
  red: 'Over capacity',
}

export function UtilizationSection({
  capacity,
  capacityByWeek = [],
  bookedHours,
}: {
  capacity: number
  capacityByWeek?: number[]
  bookedHours: number[]
}) {
  const rows = weekStarts.map((start, i) => {
    const booked = bookedHours[i] ?? 0
    const weeklyCapacity = capacityByWeek[i] ?? capacity
    const pct = utilisationPct(booked, weeklyCapacity)
    return {
      start,
      booked,
      pct,
      tone: utilisationTone(pct),
      capacity: weeklyCapacity,
      available: Math.max(0, weeklyCapacity - booked),
    }
  })

  const scaleMax = Math.max(120, ...rows.map((r) => r.pct ?? 0))
  const lineBottom = (100 / scaleMax) * 100

  return (
    <section className={cn(cardCls, 'mt-4')} aria-labelledby="util-heading">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 id="util-heading" className="text-[12px] font-medium text-[#102a55]">12-week utilisation</h2>
          <p className="mt-0.5 text-[10px] text-[#71809a]">Booked hours against effective capacity after approved leave and holidays (base capacity {capacity}h).</p>
        </div>
        <ul className="flex flex-wrap items-center gap-3 text-[9px] text-[#3b4f70]">
          <li className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-[#11a875]" />Below 90%</li>
          <li className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-[#e08a00]" />90–100%</li>
          <li className="flex items-center gap-1.5"><span className="size-2 rounded-sm bg-[#ea5263]" />Above 100%</li>
        </ul>
      </div>

      <div className="mt-5">
        <div className="relative h-[150px]">
          <div
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-[#b9c3d3]"
            style={{ bottom: `${lineBottom}%` }}
            aria-hidden="true"
          >
            <span className="absolute -top-3.5 right-0 bg-white pl-1 text-[8px] text-[#71809a]">100%</span>
          </div>
          <div className="relative flex h-full items-end gap-1.5 sm:gap-2.5">
            {rows.map((r) => (
              <div
                key={r.start}
                className="group flex h-full flex-1 flex-col justify-end"
                title={`Week of ${formatDay(r.start)}: ${r.booked}h booked of ${r.capacity}h effective capacity`}
              >
                <span className="mb-1 text-center text-[8px] font-medium text-[#3b4f70]">
                  {r.pct === null ? 'No capacity' : `${r.pct.toFixed(1)}%`}
                </span>
                <div
                  className={cn('w-full rounded-t-[4px] transition-opacity group-hover:opacity-80', toneBar[r.tone])}
                  style={{ height: `${((r.pct ?? 0) / scaleMax) * 100}%`, minHeight: 2 }}
                />
              </div>
            ))}
          </div>
        </div>
        <div className="mt-1.5 flex gap-1.5 sm:gap-2.5">
          {rows.map((r) => (
            <span key={r.start} className="flex-1 text-center text-[8px] text-[#71809a]">{formatDay(r.start)}</span>
          ))}
        </div>
      </div>

      <div className="mt-5 overflow-x-auto rounded-lg border border-[#e8edf4]">
        <table className="w-full min-w-[560px] text-left">
          <thead className="bg-[#f7f9fc]">
            <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
              <th className="px-4 py-2.5">Week starting</th>
              <th className="px-4 py-2.5">Capacity</th>
              <th className="px-4 py-2.5">Booked</th>
              <th className="px-4 py-2.5">Available</th>
              <th className="px-4 py-2.5">Utilisation</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.start} className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70]">
                <td className="px-4 py-2.5 font-medium text-[#102a55]">{formatDay(r.start)}</td>
                <td className="px-4 py-2.5">{r.capacity}h</td>
                <td className="px-4 py-2.5">{r.booked}h</td>
                <td className="px-4 py-2.5">{r.available}h</td>
                <td className="px-4 py-2.5">
                  <span className={cn('rounded-full px-2 py-1 text-[8px] font-semibold', tonePill[r.tone])}>
                    {r.pct === null ? 'No capacity · overbooked' : `${r.pct.toFixed(1)}% · ${toneLabel[r.tone]}`}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}