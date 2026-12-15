
// Client for the Python CP-SAT staffing service (solver-service/).
// Never throws: callers get { ok:false } and fall back to the TypeScript heuristic.

export type SolverPayload = {
  employees: {
    id: number
    name: string
    role: string | null
    hourly_rate: number
    weekly_capacity: number
    free_hours: number[]
    skills: Record<string, number>
    performance_rating?: number | null
    skill_meta?: Record<string, {
      years?: number | null
      certified?: boolean | null
      projects?: number | null
    }>
  }[]
  skills: { name: string; required_level: number }[]
  headcount: number
  exact_headcount?: boolean
  budget_cap: number | null
  min_level: number
  must_include: number[]
  avoid: number[]
  hours_per_week: number | null
  delivery_start: string
  delivery_end: string
  weeks: number
  top_k?: number
  time_limit_s?: number
}

export type SolverMember = {
  id: number
  name: string
  hourly_rate: number
  planned_hours_per_week: number
  cost: number
  min_free_hours: number
  fit: number
  covers: string[]
  available: boolean
}

export type SolverTeam = {
  rank: number
  member_ids: number[]
  members: SolverMember[]
  cost: number
  budget_cap: number | null
  within_budget: boolean
  score: number
  coverage: string[]
  missing_skills: string[]
  optimal: boolean
  explanation: string[]
}

export type SolverSuggestion = {
  type: 'delay_start' | 'reduce_hours' | 'raise_budget' | 'contractor'
  message: string
  offset_weeks?: number | null
  new_start?: string | null
  new_end?: string | null
  hours_per_week?: number | null
  budget_cap?: number | null
  contractor_skills?: string[] | null
  contractor_count?: number | null
}

export type SolverInfeasibility = {
  reasons: string[]
  missing_skill_report: {
    skill: string
    required_level: number
    qualified_people: number
    available_people: number
    qualified_employee_names: string[]
    available_employee_names: string[]
  }[]
  available_eligible_people: number
  headcount_shortfall: number
  nearest_team: SolverTeam | null
  nearest_violations: Record<string, unknown>
  suggestions: SolverSuggestion[]
}

export type SolverResponse = {
  status: 'feasible' | 'infeasible'
  teams: SolverTeam[]
  infeasibility: SolverInfeasibility | null
  solve_ms: number
  solver: string
}

export type SolverResult =
  | { ok: true; data: SolverResponse }
  | { ok: false; reason: string }

/** Junior/Beginner=1, Working=2, Mid/Intermediate=3, Senior=4, Advanced/Expert/Lead=5. */
export function levelToNum(level: string | number | null | undefined): number {
  if (typeof level === 'number') {
    return Number.isFinite(level) ? Math.min(5, Math.max(0, Math.round(level))) : 0
  }

  const v = (level ?? '').trim().toLowerCase()

  if (/^[1-5]$/.test(v)) return Number(v)

  switch (v) {
    case 'junior': return 1
    case 'beginner': return 1
    case 'working': return 2
    case 'mid':
    case 'intermediate': return 3
    case 'senior': return 4
    case 'advanced':
    case 'expert':
    case 'lead': return 5
    default: return 0
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value)
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every(isFiniteNumber)
}

function isSolverMember(value: unknown): value is SolverMember {
  if (!isRecord(value)) return false

  return (
    Number.isInteger(value.id) &&
    typeof value.name === 'string' &&
    isFiniteNumber(value.hourly_rate) &&
    isFiniteNumber(value.planned_hours_per_week) &&
    isFiniteNumber(value.cost) &&
    isFiniteNumber(value.min_free_hours) &&
    isFiniteNumber(value.fit) &&
    isStringArray(value.covers) &&
    typeof value.available === 'boolean'
  )
}

function isSolverTeam(value: unknown): value is SolverTeam {
  if (!isRecord(value)) return false

  return (
    Number.isInteger(value.rank) &&
    Array.isArray(value.member_ids) &&
    value.member_ids.every(id => Number.isInteger(id)) &&
    Array.isArray(value.members) &&
    value.members.every(isSolverMember) &&
    isFiniteNumber(value.cost) &&
    isNullableFiniteNumber(value.budget_cap) &&
    typeof value.within_budget === 'boolean' &&
    isFiniteNumber(value.score) &&
    isStringArray(value.coverage) &&
    isStringArray(value.missing_skills) &&
    typeof value.optimal === 'boolean' &&
    isStringArray(value.explanation)
  )
}

function isSuggestion(value: unknown): value is SolverSuggestion {
  if (!isRecord(value)) return false

  const allowedTypes = ['delay_start', 'reduce_hours', 'raise_budget', 'contractor']

  return (
    typeof value.type === 'string' &&
    allowedTypes.includes(value.type) &&
    typeof value.message === 'string' &&
    (value.offset_weeks === undefined || value.offset_weeks === null || isFiniteNumber(value.offset_weeks)) &&
    (value.new_start === undefined || value.new_start === null || typeof value.new_start === 'string') &&
    (value.new_end === undefined || value.new_end === null || typeof value.new_end === 'string') &&
    (value.hours_per_week === undefined || value.hours_per_week === null || isFiniteNumber(value.hours_per_week)) &&
    (value.budget_cap === undefined || value.budget_cap === null || isFiniteNumber(value.budget_cap)) &&
    (value.contractor_skills === undefined || value.contractor_skills === null || isStringArray(value.contractor_skills)) &&
    (value.contractor_count === undefined || value.contractor_count === null || Number.isInteger(value.contractor_count))
  )
}

function isInfeasibility(value: unknown): value is SolverInfeasibility {
  if (!isRecord(value)) return false

  const validSkillReports =
    Array.isArray(value.missing_skill_report) &&
    value.missing_skill_report.every(item => {
      if (!isRecord(item)) return false

      return (
        typeof item.skill === 'string' &&
        isFiniteNumber(item.required_level) &&
        isFiniteNumber(item.qualified_people) &&
        isFiniteNumber(item.available_people) &&
        isStringArray(item.qualified_employee_names) &&
        isStringArray(item.available_employee_names)
      )
    })

  return (
    isStringArray(value.reasons) &&
    validSkillReports &&
    isFiniteNumber(value.available_eligible_people) &&
    isFiniteNumber(value.headcount_shortfall) &&
    (value.nearest_team === null || isSolverTeam(value.nearest_team)) &&
    isRecord(value.nearest_violations) &&
    Array.isArray(value.suggestions) &&
    value.suggestions.every(isSuggestion)
  )
}

function isSolverResponse(value: unknown): value is SolverResponse {
  if (!isRecord(value)) return false

  if (
    (value.status !== 'feasible' && value.status !== 'infeasible') ||
    !Array.isArray(value.teams) ||
    !value.teams.every(isSolverTeam) ||
    !isFiniteNumber(value.solve_ms) ||
    value.solve_ms < 0 ||
    typeof value.solver !== 'string'
  ) {
    return false
  }

  if (
    value.infeasibility !== null &&
    !isInfeasibility(value.infeasibility)
  ) {
    return false
  }

  if (value.status === 'feasible') {
    return value.teams.length > 0 && value.infeasibility === null
  }

  return value.teams.length === 0 && value.infeasibility !== null
}

export async function callSolver(payload: SolverPayload): Promise<SolverResult> {
  const base = process.env.SOLVER_URL?.trim()

  if (!base) {
    return { ok: false, reason: 'SOLVER_URL is not configured' }
  }

  let endpoint: string

  try {
    const parsed = new URL(base)

    if (
      !['http:', 'https:'].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash
    ) {
      return { ok: false, reason: 'SOLVER_URL is invalid' }
    }

    endpoint = `${base.replace(/\/+$/, '')}/recommend`
  } catch {
    return { ok: false, reason: 'SOLVER_URL is invalid' }
  }

  const configuredTimeout = Number(process.env.SOLVER_TIMEOUT_MS ?? 4000)
  const timeoutMs =
    Number.isFinite(configuredTimeout) && configuredTimeout >= 250 && configuredTimeout <= 30000
      ? Math.floor(configuredTimeout)
      : 4000

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const apiKey = process.env.SOLVER_API_KEY?.trim()

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { 'X-API-Key': apiKey } : {}),
      },
      body: JSON.stringify({
        top_k: 3,
        time_limit_s: 1.5,
        ...payload,
      }),
      signal: controller.signal,
      cache: 'no-store',
      redirect: 'error',
    })

    if (!response.ok) {
      return {
        ok: false,
        reason: `Solver responded with HTTP ${response.status}`,
      }
    }

    const contentType = response.headers.get('content-type') ?? ''

    if (!contentType.toLowerCase().includes('application/json')) {
      return { ok: false, reason: 'Solver returned an invalid content type' }
    }

    let raw: unknown

    try {
      raw = await response.json()
    } catch {
      return { ok: false, reason: 'Solver returned invalid JSON' }
    }

    if (!isSolverResponse(raw)) {
      return { ok: false, reason: 'Solver returned an invalid response structure' }
    }

    return { ok: true, data: raw }
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError'

    return {
      ok: false,
      reason: aborted
        ? `Solver timed out after ${timeoutMs} ms`
        : 'Solver service is unreachable',
    }
  } finally {
    clearTimeout(timer)
  }
}
