export type Dataset = 'projects' | 'employees'
export type Row = Record<string, string>
export type Mapping = Record<string, string>
export type ImportField = { key: string; label: string; required: boolean }

export type Options = {
  companySizes: { label: string; teamSize: number }[]
  countries: string[]
  industries: string[]
  locations: string[]
  currencies: string[]
  workWeeks: string[]
  timezones: string[]
  thresholds: string[]
  inviteRoles: string[]
  importFields: Record<Dataset, ImportField[]>
  defaults: {
    companySize: string; country: string; location: string; currency: string; workWeek: string
    hoursPerDay: number; timezone: string; threshold: string; inviteRole: string
  }
}

export type Settings = {
  companyName: string; workspaceSlug?: string | null; companySize: string; country: string; teamSize: number; location: string; currency: string
  industry: string; companyDescription: string; website: string; contactEmail: string; contactPhone: string; logoUrl: string
  workWeek: string; hoursPerDay: number; timezone: string; threshold: string; onboardingCompleted: boolean
}

export type Invite = { id: number; email: string; role: string; status: string; inviteUrl?: string; emailSent?: boolean; expires_at?: string }

// Props every wizard step receives from the page
export type StepProps = { options: Options; onNext: () => void; onBack?: () => void }
