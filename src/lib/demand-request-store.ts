'use client'

import { useSyncExternalStore } from 'react'

export type DemandRequest = {
  id: string
  title: string
  outcome: string
  businessValue: string
  urgency: string
  skills: string
  targetDates: string
  budgetCap: string
  requestedBy: string
  submittedOn: string
}

export const businessValueOptions = [
  { value: 'High — revenue impact', short: 'High · Revenue' },
  { value: 'High — cost saving', short: 'High · Cost' },
  { value: 'Medium — efficiency', short: 'Medium · Efficiency' },
  { value: 'Low — nice to have', short: 'Low · Optional' },
]

export const urgencyOptions = [
  { value: 'Start within 2 weeks', short: 'Within 2 weeks' },
  { value: 'Start within 4 weeks', short: 'Within 4 weeks' },
  { value: 'Start within 8 weeks', short: 'Within 8 weeks' },
  { value: 'Next quarter', short: 'Next quarter' },
]

let current: DemandRequest = {
  id: 'REQ-024',
  title: 'Mobile checkout team',
  outcome: 'Create a focused team to improve checkout conversion and launch the new mobile payment flow.',
  businessValue: 'High — revenue impact',
  urgency: 'Start within 4 weeks',
  skills: 'React Native, Node.js, QA',
  targetDates: '09 Sep – 29 Nov 2024',
  budgetCap: 'Rs 3,200,000',
  requestedBy: 'Ali Raza',
  submittedOn: '19 Aug',
}

const listeners = new Set<() => void>()

export function saveDemandRequest(next: Omit<DemandRequest, 'id' | 'requestedBy' | 'submittedOn'>) {
  current = { ...current, ...next }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useDemandRequest() {
  return useSyncExternalStore(subscribe, () => current, () => current)
}

export function shortLabel(options: { value: string; short: string }[], value: string) {
  return options.find((option) => option.value === value)?.short ?? value
}

export function formatBudget(value: string) {
  const amount = Number(value.replace(/[^\d.]/g, ''))
  if (!amount) return value
  if (amount >= 1_000_000) return `Rs ${+(amount / 1_000_000).toFixed(1)}m`
  if (amount >= 1_000) return `Rs ${+(amount / 1_000).toFixed(1)}k`
  return `Rs ${amount}`
}

export function formatSkills(value: string) {
  return value.replace(/\.js\b/gi, '')
}

export function formatDates(value: string) {
  return value.replace(/\s+\d{4}\s*$/, '')
}
