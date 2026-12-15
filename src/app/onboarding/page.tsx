'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { CreateWorkspaceScreen } from '@/components/onboarding/create-workspace-screen'
import { CompanyProfileStep } from '@/components/onboarding/company-profile-step'
import { BringInDataStep } from '@/components/onboarding/bring-in-data-step'
import { InviteTeamStep } from '@/components/onboarding/invite-team-step'
import { WorkingCalendarStep } from '@/components/onboarding/working-calendar-step'
import { WizardShell } from '@/components/onboarding/ui'
import { useOnboardingOptions } from '@/components/onboarding/use-onboarding-options'

export default function OnboardingPage() {
  const router = useRouter()
  const { options, error } = useOnboardingOptions()
  const [step, setStep] = useState(0) // 0 = Create workspace, 1–4 = guided setup

  if (error) return <main className="flex min-h-screen items-center justify-center text-sm text-red-600">{error}</main>
  if (!options) return <main className="flex min-h-screen items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-[#2868e8]" /></main>

  if (step === 0) return <CreateWorkspaceScreen options={options} onCreated={() => setStep(1)} />

  const next = () => setStep(s => s + 1)
  const back = () => setStep(s => s - 1)
  const goDashboard = () => router.replace('/dashboard')

  return (
    <WizardShell step={step} onSaveAndExit={goDashboard}>
      {step === 1 && <CompanyProfileStep options={options} onNext={next} />}
      {step === 2 && <BringInDataStep options={options} onNext={next} onBack={back} />}
      {step === 3 && <InviteTeamStep options={options} onNext={next} onBack={back} />}
      {step === 4 && <WorkingCalendarStep options={options} onNext={goDashboard} onBack={back} />}
    </WizardShell>
  )
}
