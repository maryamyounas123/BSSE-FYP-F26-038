'use client'
import { useEffect, useState } from 'react'
import { onboardingApi } from './api'
import { ErrorText, Field, Select, StepHeader, inputCls } from './ui'
import type { StepProps } from './types'

export function CompanyProfileStep({ options, onNext }: StepProps) {
  const [companyName, setCompanyName] = useState('')
  const [teamSize, setTeamSize] = useState('')
  const [location, setLocation] = useState(options.defaults.location)
  const [currency, setCurrency] = useState(options.defaults.currency)
  const [industry, setIndustry] = useState('Software & Technology')
  const [companyDescription, setCompanyDescription] = useState('')
  const [website, setWebsite] = useState('')
  const [contactEmail, setContactEmail] = useState('')
  const [contactPhone, setContactPhone] = useState('')
  const [logoUrl, setLogoUrl] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    onboardingApi.getSettings().then(s => {
      setCompanyName(s.companyName); setTeamSize(String(s.teamSize)); setLocation(s.location); setCurrency(s.currency)
      setIndustry(s.industry || 'Software & Technology'); setCompanyDescription(s.companyDescription || '')
      setWebsite(s.website || ''); setContactEmail(s.contactEmail || ''); setContactPhone(s.contactPhone || ''); setLogoUrl(s.logoUrl || '')
    }).catch(e => setError(e instanceof Error ? e.message : 'Could not load your profile.')).finally(() => setLoading(false))
  }, [])

  async function save() {
    setError('')
    if (companyName.trim().length < 2) return setError('Please enter your company name.')
    if (!(Number(teamSize) >= 1)) return setError('Team size must be at least 1.')
    if (website && !/^https?:\/\//i.test(website)) return setError('Website must start with https:// or http://.')
    if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) return setError('Enter a valid company contact email.')
    if (logoUrl && !/^https?:\/\//i.test(logoUrl)) return setError('Logo URL must start with https:// or http://.')
    setBusy(true)
    try { await onboardingApi.saveSettings({ companyName: companyName.trim(), teamSize: Number(teamSize), location, currency, industry, companyDescription, website, contactEmail, contactPhone, logoUrl }); onNext() }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save.') }
    finally { setBusy(false) }
  }

  return (
    <>
      <StepHeader title="Company profile" subtitle="Add the company details that will identify this workspace." busy={busy || loading} onContinue={save} />
      <div className="mt-6 grid grid-cols-1 gap-x-4 gap-y-4 sm:grid-cols-2">
        <Field id="cn" label="Company name"><input id="cn" value={companyName} onChange={e => setCompanyName(e.target.value)} className={inputCls} /></Field>
        <Field id="ts" label="Team size"><input id="ts" type="number" min={1} value={teamSize} onChange={e => setTeamSize(e.target.value)} className={inputCls} /></Field>
        <Field id="loc" label="Location"><Select id="loc" value={location} onChange={setLocation} options={options.locations} /></Field>
        <Field id="cur" label="Currency"><Select id="cur" value={currency} onChange={setCurrency} options={options.currencies} /></Field>
        <Field id="industry" label="Industry"><Select id="industry" value={industry} onChange={setIndustry} options={options.industries} /></Field>
        <Field id="website" label="Company website (optional)"><input id="website" type="url" placeholder="https://company.com" value={website} onChange={e => setWebsite(e.target.value)} className={inputCls} /></Field>
        <Field id="contactEmail" label="Company contact email (optional)"><input id="contactEmail" type="email" value={contactEmail} onChange={e => setContactEmail(e.target.value)} className={inputCls} /></Field>
        <Field id="contactPhone" label="Company phone (optional)"><input id="contactPhone" type="tel" value={contactPhone} onChange={e => setContactPhone(e.target.value)} className={inputCls} /></Field>
        <Field id="logoUrl" label="Company logo URL (optional)"><input id="logoUrl" type="url" placeholder="https://company.com/logo.png" value={logoUrl} onChange={e => setLogoUrl(e.target.value)} className={inputCls} /></Field>
        <Field id="description" label="Company description (optional)" className="sm:col-span-2"><textarea id="description" rows={3} maxLength={1000} value={companyDescription} onChange={e => setCompanyDescription(e.target.value)} className={`${inputCls} h-auto py-2`} placeholder="Briefly describe your company and what your teams deliver." /></Field>
      </div>
      <ErrorText>{error}</ErrorText>
      <div className="mt-10" />
    </>
  )
}
