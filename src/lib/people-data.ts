// Shared employee types and helpers for the People directory and profile screens.

export type EmploymentStatus = 'Active' | 'On Leave' | 'Probation'
export type SkillLevel = 'Beginner' | 'Intermediate' | 'Advanced' | 'Expert'
export type AllocationStatus = 'Active' | 'Planned' | 'At Risk' | 'On Hold'
export type LeaveStatus = 'Approved' | 'Pending' | 'Rejected'
export type LeaveType = 'Annual' | 'Sick' | 'Casual'
export type LeaveDuration = 'Full day' | 'Half day'
export type DirectoryStatus = 'Overbooked' | 'Available' | 'Allocated'

export type Skill = {
  name: string
  level: SkillLevel
  yearsExperience?: number
  certified?: boolean
  projectsDone?: number
}

export type Allocation = {
  id: string
  project: string
  status: AllocationStatus
  /** ISO dates (YYYY-MM-DD) */
  start: string
  end: string
  hoursPerWeek: number
}

export type LeaveRecord = {
  id: string
  type: LeaveType
  /** ISO dates (YYYY-MM-DD) */
  from: string
  to: string
  status: LeaveStatus
  /** Optional so existing records stay valid. Missing means 'Full day'. */
  duration?: LeaveDuration
  reason?: string
  /** ISO date the request was raised */
  requestedOn?: string
}

export type Employee = {
  id: string
  employeeId: string
  name: string
  email: string
  role: string
  department: string
  team: string
  location: string
  status: EmploymentStatus | null
  weeklyCapacity: number
  performanceRating: number | null
  capacityByWeek: Array<{
    weekStart: string
    effectiveCapacity: number
    bookedHours: number
    availableHours: number
    overallocatedHours: number
  }>
  /** Cost per hour in PKR */
  costRate: number | null
  canManage?: boolean
  canDelete?: boolean
  skills: Skill[]
  allocations: Allocation[]
  /** Booked hours for each of the next 12 weeks (index 0 = current week) */
  bookedHours: number[]
  leave: LeaveRecord[]
}

export type EmployeePatch = Partial<Pick<Employee, 'name' | 'role' | 'department' | 'weeklyCapacity' | 'performanceRating' | 'skills'>>

export const employmentStatuses: EmploymentStatus[] = ['Active', 'On Leave', 'Probation']
export const skillLevels: SkillLevel[] = ['Beginner', 'Intermediate', 'Advanced', 'Expert']
export const departments = ['Engineering', 'Design', 'Quality Assurance', 'Data', 'Mobile']

/** Monday dates of the 12-week window shown on the profile. */
export const weekStarts: string[] = (() => {
  const monday = new Date()
  const day = monday.getUTCDay() || 7
  monday.setUTCDate(monday.getUTCDate() - day + 1)
  monday.setUTCHours(0, 0, 0, 0)
  return Array.from({ length: 12 }, (_, index) => {
    const week = new Date(monday)
    week.setUTCDate(monday.getUTCDate() + index * 7)
    return week.toISOString().slice(0, 10)
  })
})()
function apiRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object') throw new Error('Invalid employee API response.')
  return value as Record<string, unknown>
}

function apiString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback
}

function apiDate(value: unknown): string {
  if (typeof value !== 'string' && !(value instanceof Date)) throw new Error('Invalid employee date returned by the API.')
  return String(value).slice(0, 10)
}

type CapacityOverloadSummary = { employee_id: number; week_start: string; overallocated_hours: number }

function capacityOverloadsFrom(value: unknown): CapacityOverloadSummary[] {
  const body = apiRecord(value)
  if (!Array.isArray(body.capacity_overloads)) return []
  return body.capacity_overloads.map((entry) => {
    const row = apiRecord(entry)
    return {
      employee_id: Number(row.employee_id),
      week_start: apiDate(row.week_start),
      overallocated_hours: Number(row.overallocated_hours),
    }
  })
}

function normalizeSkillLevel(value: unknown): SkillLevel {
  if (value === 'Beginner' || value === 'Junior') return 'Beginner'
  if (value === 'Intermediate' || value === 'Mid') return 'Intermediate'
  if (value === 'Advanced' || value === 'Senior') return 'Advanced'
  if (value === 'Expert') return 'Expert'
  return 'Intermediate'
}

function isAllocationStatus(value: unknown): value is AllocationStatus {
  return value === 'Active' || value === 'Planned' || value === 'At Risk' || value === 'On Hold'
}

function mapEmployee(value: unknown): Employee {
  const row = apiRecord(value)
  const id = String(row.id ?? '')
  if (!/^\d+$/.test(id)) throw new Error('The employees API returned an invalid employee ID.')
  const rawSkills = Array.isArray(row.skills) ? row.skills : []
  const skills = rawSkills.map((value) => {
    const skill = apiRecord(value)
    return {
      name: apiString(skill.name),
      level: normalizeSkillLevel(skill.level),
      yearsExperience: Number.isFinite(Number(skill.years_experience))
        ? Number(skill.years_experience)
        : 0,
      certified: skill.certified === true,
      projectsDone: Number.isFinite(Number(skill.projects_done))
        ? Number(skill.projects_done)
        : 0,
    }
  })
  const rawAllocations = Array.isArray(row.allocations) ? row.allocations : []
  const allocations = rawAllocations.map((value) => {
    const allocation = apiRecord(value)
    return {
      id: String(allocation.id),
      project: apiString(allocation.project),
      status: isAllocationStatus(allocation.status) ? allocation.status : 'Active',
      start: apiDate(allocation.start),
      end: apiDate(allocation.end),
      hoursPerWeek: Number(allocation.hoursPerWeek),
    }
  })
  const rawLeave = Array.isArray(row.leave) ? row.leave : []
  const leave = rawLeave.map((value) => {
    const entry = apiRecord(value)
    const rawType = String(entry.type).toLowerCase()
    const rawStatus = String(entry.status).toLowerCase()
    const type = ['annual', 'sick', 'casual'].includes(rawType) ? rawType : 'casual'
    const leaveStatus = ['approved', 'pending', 'rejected'].includes(rawStatus) ? rawStatus : 'pending'
    return {
      id: String(entry.id),
      type: (type[0]!.toUpperCase() + type.slice(1)) as LeaveType,
      from: apiDate(entry.from),
      to: apiDate(entry.to),
      status: (leaveStatus[0]!.toUpperCase() + leaveStatus.slice(1)) as LeaveStatus,
      duration: entry.duration === 'Half day' ? 'Half day' as const : 'Full day' as const,
      ...(typeof entry.reason === 'string' ? { reason: entry.reason } : {}),
      ...(entry.requestedOn ? { requestedOn: apiDate(entry.requestedOn) } : {}),
    }
  })
  const status = row.status
  return {
    id,
    employeeId: id,
    name: apiString(row.name),
    email: apiString(row.email, 'Not recorded') || 'Not recorded',
    role: apiString(row.role),
    department: apiString(row.department),
    team: apiString(row.team, apiString(row.department)),
    location: apiString(row.location, 'Not recorded'),
    status: status === 'Active' || status === 'On Leave' || status === 'Probation' ? status : null,
    weeklyCapacity: Number(row.weeklyCapacity),
    performanceRating:
      row.performance_rating == null
        ? null
        : Number.isFinite(Number(row.performance_rating))
          ? Number(row.performance_rating)
          : null,
    capacityByWeek: Array.isArray(row.capacityByWeek)
      ? row.capacityByWeek.map((value) => {
          const capacity = apiRecord(value)
          return {
            weekStart: apiDate(capacity.weekStart),
            effectiveCapacity: Number(capacity.effectiveCapacity),
            bookedHours: Number(capacity.bookedHours),
            availableHours: Number(capacity.availableHours),
            overallocatedHours: Number(capacity.overallocatedHours),
          }
        })
      : [],
    costRate: typeof row.costRate === 'number' ? row.costRate : null,
    canManage: row.canManage === true,
    canDelete: row.canDelete === true,
    skills,
    allocations,
    bookedHours: Array.isArray(row.bookedHours) ? row.bookedHours.map(Number) : [],
    leave,
  }
}

async function responseJson(response: Response): Promise<unknown> {
  const body: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const row = body && typeof body === 'object' ? body as Record<string, unknown> : {}
    throw new Error(typeof row.message === 'string' ? row.message : 'Employee request failed.')
  }
  return body
}

/** Read the profile using its database employee ID. */
export async function fetchEmployee(id: string): Promise<Employee | null> {
  const response = await fetch(`/api/employees/${encodeURIComponent(id)}`)
  if (response.status === 404 || response.status === 400) return null
  const body = apiRecord(await responseJson(response))
  return mapEmployee(body.employee)
}

/** Update database-backed employee fields and reload their complete profile. */
export async function saveEmployee(
  current: Employee,
  patch: EmployeePatch,
): Promise<{ employee: Employee; capacityOverloads: CapacityOverloadSummary[] }> {
  const body: {
    name: string
    role: string
    department: string
    weekly_capacity: number
    performance_rating?: number | null
    skills?: {
      name: string
      level: SkillLevel
      years_experience: number
      certified: boolean
      projects_done: number
    }[]
  } = {
    name: patch.name ?? current.name,
    role: patch.role ?? current.role,
    department: patch.department ?? current.department,
    weekly_capacity: patch.weeklyCapacity ?? current.weeklyCapacity,
  }
  if (patch.performanceRating !== undefined) {
    body.performance_rating = patch.performanceRating
  }
  if (patch.skills) {
    body.skills = patch.skills.map((skill) => ({
      name: skill.name,
      level: skill.level,
      years_experience: skill.yearsExperience ?? 0,
      certified: skill.certified ?? false,
      projects_done: skill.projectsDone ?? 0,
    }))
  }
  const response = await fetch(`/api/employees/${encodeURIComponent(current.id)}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const result = apiRecord(await responseJson(response))
  const updated = await fetchEmployee(current.id)
  if (!updated) throw new Error('The employee profile was not found after saving.')
  return { employee: updated, capacityOverloads: capacityOverloadsFrom(result) }
}

export type EmployeeDirectoryItem = {
  id: string
  name: string
  role: string
  team: string
  skills: string
  accountEmail: string | null
  accountRole: string | null
  utilisation: number | null
  status: DirectoryStatus
}

export async function fetchEmployeeDirectory(): Promise<EmployeeDirectoryItem[]> {
  const response = await fetch('/api/employees', { cache: 'no-store' })
  const body = apiRecord(await responseJson(response))
  if (!Array.isArray(body.employees)) throw new Error('The employees API returned an invalid response.')
  return body.employees.map((value) => {
    const row = apiRecord(value)
    const id = String(row.id ?? '')
    if (!/^\d+$/.test(id)) throw new Error('The employees API returned an invalid employee ID.')
    const capacity = Number(row.effective_capacity ?? row.weekly_capacity)
    const bookedHours = Number(row.booked_hours)
    const skills = Array.isArray(row.skills)
      ? row.skills
          .map((skill) => apiRecord(skill))
          .slice(0, 2)
          .map((skill) => apiString(skill.name))
          .filter(Boolean)
          .join(', ')
      : ''
    const utilisation = utilisationPct(bookedHours, capacity)
    return {
      id,
      name: apiString(row.name),
      role: apiString(row.role),
      team: apiString(row.department),
      skills,
      accountEmail: typeof row.account_email === 'string' ? row.account_email : null,
      accountRole: typeof row.account_role === 'string' ? row.account_role : null,
      utilisation,
      status: directoryStatus(utilisation),
    }
  })
}

// ---------------------------------------------------------------------------
// Calculations shared by the directory and the profile
// ---------------------------------------------------------------------------

export type UtilisationTone = 'green' | 'amber' | 'red'

export function utilisationPct(booked: number, capacity: number): number | null {
  if (capacity <= 0) return booked > 0 ? null : 0
  return (booked / capacity) * 100
}

/** Green below 90%, amber from 90 to 100%, red above 100%. */
export function utilisationTone(pct: number | null): UtilisationTone {
  if (pct === null) return 'red'
  if (pct > 100) return 'red'
  if (pct >= 90) return 'amber'
  return 'green'
}

export function allocatedHours(e: Employee): number {
  return e.allocations.reduce((sum, a) => sum + a.hoursPerWeek, 0)
}

export function directoryStatus(pct: number | null): DirectoryStatus {
  if (pct === null) return 'Overbooked'
  if (pct > 100) return 'Overbooked'
  if (pct >= 90) return 'Allocated'
  return 'Available'
}

// ---------------------------------------------------------------------------
// Date helpers (UTC based so server and browser render the same text)
// ---------------------------------------------------------------------------

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function parts(iso: string) {
  const [y, m, d] = iso.split('-').map(Number)
  return { y, m: m - 1, d }
}

export function formatDay(iso: string): string {
  const { d, m } = parts(iso)
  return `${d} ${months[m]}`
}

export function formatDate(iso: string): string {
  const { y } = parts(iso)
  return `${formatDay(iso)} ${y}`
}

export function formatRange(from: string, to: string): string {
  if (from === to) return formatDate(from)
  const a = parts(from)
  const b = parts(to)
  if (a.y === b.y && a.m === b.m) return `${a.d}–${b.d} ${months[b.m]} ${b.y}`
  if (a.y === b.y) return `${formatDay(from)} – ${formatDate(to)}`
  return `${formatDate(from)} – ${formatDate(to)}`
}

/** Monday–Friday days between two ISO dates, inclusive. */
export function workingDays(from: string, to: string): number {
  const a = parts(from)
  const b = parts(to)
  const cursor = new Date(Date.UTC(a.y, a.m, a.d))
  const end = new Date(Date.UTC(b.y, b.m, b.d))
  let count = 0
  while (cursor <= end) {
    const day = cursor.getUTCDay()
    if (day !== 0 && day !== 6) count += 1
    cursor.setUTCDate(cursor.getUTCDate() + 1)
  }
  return count
}

export function initialsOf(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('')
}

export function formatCostRate(rate: number): string {
  return `PKR ${rate.toLocaleString('en-US')}/h`
}