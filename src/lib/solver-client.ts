// Client for the Python CP-SAT staffing service (solver-service/).
// Never throws: callers get { ok:false } and fall back to the TypeScript heuristic,
// so the Team Recommendation screens keep working when the service is down.

export type SolverPayload = {
  employees: {
    id: number
    name: string
    role: string | null
    hourly_rate: number
    weekly_capacity: number
    free_hours: number[]
    skills: Record<string, number>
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
  id: number; name: string; hourly_rate: number; planned_hours_per_week: number
  cost: number; min_free_hours: number; fit: number; covers: string[]; available: boolean
}
export type SolverTeam = {
  rank: number; member_ids: number[]; members: SolverMember[]; cost: number
  budget_cap: number | null; within_budget: boolean; score: number
  coverage: string[]; missing_skills: string[]; optimal: boolean; explanation: string[]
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
    skill: string; required_level: number; qualified_people: number; available_people: number
    qualified_employee_names: string[]; available_employee_names: string[]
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

/** Junior=1, Mid=3, Senior=4, Advanced=5; numeric strings "1".."5" are accepted as-is. */
export function levelToNum(level: string | number | null | undefined): number {
  if (typeof level === 'number') return Math.min(5, Math.max(0, Math.round(level)))
  const v = (level ?? '').trim().toLowerCase()
  if (/^[1-5]$/.test(v)) return Number(v)
  switch (v) {
    case 'junior': return 1
    case 'mid': return 3
    case 'senior': return 4
    case 'advanced': case 'expert': case 'lead': return 5
    default: return 0
  }
}

export async function callSolver(payload: SolverPayload): Promise<SolverResult> {
  const base = process.env.SOLVER_URL
  if (!base) return { ok: false, reason: 'SOLVER_URL is not configured' }

  const timeoutMs = Number(process.env.SOLVER_TIMEOUT_MS ?? 4000)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const response = await fetch(`${base.replace(/\/$/, '')}/recommend`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(process.env.SOLVER_API_KEY ? { 'X-API-Key': process.env.SOLVER_API_KEY } : {}) },
      body: JSON.stringify({ top_k: 3, time_limit_s: 1.5, ...payload }),
      signal: controller.signal,
      cache: 'no-store',
    })
    if (!response.ok) {
      return { ok: false, reason: `Solver responded with HTTP ${response.status}` }
    }
    const data = (await response.json()) as SolverResponse
    if (data?.status !== 'feasible' && data?.status !== 'infeasible') {
      return { ok: false, reason: 'Solver returned an unexpected response' }
    }
    return { ok: true, data }
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError'
    return {
      ok: false,
      reason: aborted ? `Solver timed out after ${timeoutMs} ms` : 'Solver service is unreachable',
    }
  } finally {
    clearTimeout(timer)
  }
}

