'use client'
import { useEffect, useState } from 'react'
import { onboardingApi } from './api'
import { ErrorText, Field, Select, StepFooter, StepHeader, inputCls } from './ui'
import type { StepProps } from './types'

export function WorkingCalendarStep({ options, onNext, onBack }: StepProps) {
  const [workWeek, setWorkWeek] = useState(options.defaults.workWeek)
  const [hoursPerDay, setHoursPerDay] = useState(String(options.defaults.hoursPerDay))
  const [timezone, setTimezone] = useState(options.defaults.timezone)
  const [threshold, setThreshold] = useState(options.defaults.threshold)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    onboardingApi.getSettings().then(s => {
      setWorkWeek(s.workWeek); setHoursPerDay(String(s.hoursPerDay)); setTimezone(s.timezone); setThreshold(s.threshold)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [])

  async function finish() {
    setError('')
    const hours = Number(hoursPerDay)
    if (!(hours >= 1 && hours <= 24)) return setError('Hours per day must be between 1 and 24.')
    setBusy(true)
    try { await onboardingApi.saveSettings({ workWeek, hoursPerDay: hours, timezone, threshold, onboardingCompleted: true }); onNext() }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save.') }
    finally { setBusy(false) }
  }

  return (
    <>
      <StepHeader title="Working calendar" subtitle="Set the default week and capacity rules." buttonLabel="Finish setup" busy={busy || loading} onContinue={finish} />
      <div className="mt-6 grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
        <Field id="ww" label="Work week"><Select id="ww" value={workWeek} onChange={setWorkWeek} options={options.workWeeks} /></Field>
        <Field id="hp" label="Hours per day"><input id="hp" type="number" min={1} max={24} value={hoursPerDay} onChange={e => setHoursPerDay(e.target.value)} className={inputCls} /></Field>
        <Field id="tz" label="Timezone"><Select id="tz" value={timezone} onChange={setTimezone} options={options.timezones} /></Field>
        <Field id="th" label="Capacity threshold"><Select id="th" value={threshold} onChange={setThreshold} options={options.thresholds} /></Field>
      </div>
      <ErrorText>{error}</ErrorText>
      <StepFooter onBack={onBack} />
    </>
  )
}
