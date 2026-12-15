import { withRequestTenant } from '@/lib/auth'

import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { pool } from '@/lib/db'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  compareCandidates,
  recommendTeams,
  scoreBreakdownForTeam,
  scoreCandidate,
  parseWeights,
  DEFAULT_WEIGHTS,
  type ScoredCandidate,
  type ScoringWeights,
} from '@/lib/team-scoring'
import { authorizeApiRequest } from '@/lib/api-permission-guard'
import { hasPermission } from '@/lib/permissions'
import { logApiError } from '@/lib/api-error'
import {
  callSolver,
  levelToNum,
  type SolverPayload,
  type SolverTeam,
} from '@/lib/solver-client'

type PersistedTeam = {
  id: number
  member_ids: number[]
  score?: number
  cost?: number | null
  coverage?: string[]
  explanation?: string[]
  reason?: string
}

const DELAY_BUFFER_WEEKS = 12

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Solver rejects skill names that differ only by case/whitespace; merge them, keeping the highest level. */
function dedupeEmployeeSkills(skills: Record<string, number>): Record<string, number> {
  const out = new Map<string, [string, number]>()
  for (const [name, level] of Object.entries(skills)) {
    const clean = name.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    const prev = out.get(key)
    const lvl = Math.round(level)
    if (!Number.isFinite(lvl) || lvl < 1 || lvl > 5) continue
    if (!prev || lvl > prev[1]) out.set(key, [clean, lvl])
  }
  return Object.fromEntries(Array.from(out.values()))
}

function dedupeEmployeeSkillMeta(
  meta: Record<string, { years: number; certified: boolean; projects: number }>,
): Record<string, { years: number; certified: boolean; projects: number }> {
  const out = new Map<
    string,
    [string, { years: number; certified: boolean; projects: number }]
  >()
  for (const [name, value] of Object.entries(meta)) {
    const clean = name.trim()
    if (!clean) continue
    const key = clean.toLowerCase()
    const previous = out.get(key)
    if (!previous) {
      out.set(key, [clean, value])
      continue
    }
    out.set(key, [
      previous[0],
      {
        years: Math.max(previous[1].years, value.years),
        certified: previous[1].certified || value.certified,
        projects: Math.max(previous[1].projects, value.projects),
      },
    ])
  }
  return Object.fromEntries(Array.from(out.values()))
}

function withoutCostPart(value: unknown): Record<string, unknown> | null {
  if (!isRecord(value)) return null
  const result = { ...value }
  delete result.cost
  return result
}

function withoutCostMentions(value: unknown): unknown {
  if (typeof value !== 'string') return value
  return value
    .split('. ')
    .filter((sentence) => !/cost|budget/i.test(sentence))
    .join('. ')
}

function redactTeamCost(team: Record<string, unknown>): Record<string, unknown> {
  const safeTeam = { ...team }
  delete safeTeam.cost
  delete safeTeam.budget_cap
  delete safeTeam.within_budget

  const scoreBreakdown = withoutCostPart(safeTeam.score_breakdown)
  if (scoreBreakdown) safeTeam.score_breakdown = scoreBreakdown
  if (Array.isArray(safeTeam.explanation)) {
    safeTeam.explanation = safeTeam.explanation.filter(
      (item): item is string =>
        typeof item === 'string' && !/cost|budget/i.test(item),
    )
  }
  safeTeam.reason = withoutCostMentions(safeTeam.reason)

  if (Array.isArray(safeTeam.members)) {
    safeTeam.members = safeTeam.members.map((member) => {
      if (!isRecord(member)) return member
      const safeMember = { ...member }
      delete safeMember.hourly_rate
      delete safeMember.cost
      delete safeMember.cost_score
      const memberBreakdown = withoutCostPart(safeMember.score_breakdown)
      if (memberBreakdown) safeMember.score_breakdown = memberBreakdown
      safeMember.reason = withoutCostMentions(safeMember.reason)
      return safeMember
    })
  }

  return safeTeam
}

function dedupeRequiredSkills(
  skills: { name: string; required_level: number }[],
): { name: string; required_level: number }[] {
  const out = new Map<string, { name: string; required_level: number }>()
  for (const s of skills) {
    const key = s.name.toLowerCase()
    const prev = out.get(key)
    if (!prev || s.required_level > prev.required_level) out.set(key, s)
  }
  return Array.from(out.values())
}

const weightSchema = z
  .object({
    skills:               z.number().min(0).max(100),
    availability:         z.number().min(0).max(100),
    experience:           z.number().min(0).max(100),
    performance:          z.number().min(0).max(100),
    cost:                 z.number().min(0).max(100),
    bonus:                z.number().min(0).max(100),
    domain_fit:           z.number().min(0).max(100).optional().default(0),
    delivery_reliability: z.number().min(0).max(100).optional().default(0),
  })
  .optional()

const requirementSchema = z.object({
  project_id: z.number().int().positive(),
  headcount: z.number().int().min(1).max(20),
  budget_cap: z.number().positive().nullable(),
  delivery_start: z.string().date(),
  delivery_end: z.string().date(),
  min_level: z.number().int().min(1).max(5).default(1),
  must_include: z.array(z.number().int().positive()).max(20).default([]),
  avoid: z.array(z.number().int().positive()).max(100).default([]),
  hours_per_week: z.number().positive().max(80).nullable().default(null),
  exact_headcount: z.boolean().default(true),
  scoring_weights: weightSchema,
  skills: z.array(z.object({
    name: z.string().trim().min(1).max(100),
    required_level: z.enum([
      'Junior',
      'Mid',
      'Senior',
      'Advanced',
    ]),
  })).min(1).max(20),
}).refine((value) => value.delivery_end >= value.delivery_start, {
  message: 'Delivery end cannot be before delivery start',
  path: ['delivery_end'],
}).refine((value) => value.delivery_start >= new Date().toISOString().slice(0, 10), {
  message: 'Delivery start must be today or in the future',
  path: ['delivery_start'],
}).refine((value) => !value.must_include.some((id) => value.avoid.includes(id)), {
  message: 'An employee cannot be both must-include and avoid',
  path: ['avoid'],
}).refine((value) => value.must_include.length <= value.headcount, {
  message: 'Must-include list is larger than the headcount',
  path: ['must_include'],
})

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
  const apiAuthorizationError = await authorizeApiRequest(
    request,
    'team_recommendations.view',
  )
  if (apiAuthorizationError) return apiAuthorizationError

  const user = await getAuthUser(request)
  if (!user) {
    return NextResponse.json(
      { message: 'Authentication required' },
      { status: 401 },
    )
  }

  const canViewBudget = await hasPermission(user, 'budget.view')

  const client: PoolClient = await pool.connect()

  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true)`,
      [String(user.tenantId)],
    )

    const searchParams = new URL(request.url).searchParams
    const requirementId = searchParams.get('requirement_id')
    const exactHeadcountParam = searchParams.get('exact_headcount')
    const weightsParam = searchParams.get('scoring_weights')

    if (!requirementId) {
      const [projects, skills, employees] = await Promise.all([
        client.query(
          `SELECT id, name FROM projects
           WHERE tenant_id = $1
           ORDER BY name`,
          [user.tenantId],
        ),
        client.query(
          `SELECT id, name FROM skills ORDER BY name`,
        ),
        client.query(
          `SELECT id, name, role
           FROM employees
           WHERE tenant_id = $1
           ORDER BY name`,
          [user.tenantId],
        ),
      ])

      await client.query('COMMIT')

      return NextResponse.json({
        success: true,
        projects: projects.rows,
        skills: skills.rows,
        employees: employees.rows,
      })
    }

    if (!/^[1-9]\d{0,17}$/.test(requirementId)) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'Invalid requirement ID' },
        { status: 400 },
      )
    }

    const requirement = await client.query(
      `SELECT tr.id, tr.project_id, p.name AS project_name,
              tr.headcount, tr.budget_cap,
              TO_CHAR(tr.delivery_start, 'YYYY-MM-DD') AS delivery_start,
              TO_CHAR(tr.delivery_end, 'YYYY-MM-DD') AS delivery_end
       FROM team_requirements tr
       JOIN projects p ON p.id = tr.project_id
       WHERE tr.id = $1 AND p.tenant_id = $2`,
      [requirementId, user.tenantId],
    )

    if (!requirement.rowCount) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'Team requirement not found' },
        { status: 404 },
      )
    }

    const skills = await client.query(
      `SELECT s.name, rs.required_level
       FROM requirement_skills rs
       JOIN skills s ON s.id = rs.skill_id
       WHERE rs.requirement_id = $1
       ORDER BY s.name`,
      [requirementId],
    )

    /*
     * Legacy requirements may not have a recommendation_request row.
     * In that case, use documented defaults.
     *
     * A database error is NOT treated as a legacy row:
     * query errors now reach the main error handler.
     */
    const extraResult = await client.query(
      `SELECT id, min_level, must_include, avoid, hours_per_week
       FROM recommendation_request
       WHERE requirement_id = $1
         AND tenant_id = $2
       LIMIT 1`,
      [requirementId, user.tenantId],
    )

    const extraRow = extraResult.rows[0] ?? null

    const constraints = {
      request_id: extraRow ? Number(extraRow.id) : null,
      min_level: extraRow ? Number(extraRow.min_level) : 1,
      must_include: ((extraRow?.must_include ?? []) as number[]).map(Number),
      avoid: ((extraRow?.avoid ?? []) as number[]).map(Number),
      hours_per_week:
        extraRow?.hours_per_week == null
          ? null
          : Number(extraRow.hours_per_week),
      exact_headcount: exactHeadcountParam === 'false' ? false : true,
    }

    // Parse scoring weights BEFORE scoreCandidate so the correct weights are used.
    // This must come before the scored/candidates computation below.
    let scoringWeights: ScoringWeights = DEFAULT_WEIGHTS
    if (weightsParam) {
      try {
        scoringWeights = parseWeights(JSON.parse(decodeURIComponent(weightsParam)))
      } catch {
        // malformed param — use default
      }
    }

    const rawRows = await client.query(
      `WITH weeks AS (
         SELECT generate_series(
           date_trunc('week', $3::date)::date,
           date_trunc('week', $4::date)::date + ($5::integer * 7),
           interval '7 days'
         )::date AS week_start
       ),
       employee_week AS (
         SELECT e.id, w.week_start, e.weekly_capacity,
                (w.week_start <= date_trunc('week', $4::date)::date) AS in_window,
                COALESCE(booked.hours, 0) AS booked_hours,
                COALESCE(deduction.hours, 0) AS deduction_hours
         FROM employees e
         CROSS JOIN weeks w
         LEFT JOIN LATERAL (
           SELECT SUM(a.allocation_hours) AS hours
           FROM allocations a
           WHERE a.tenant_id = e.tenant_id
             AND a.employee_id = e.id
             AND a.week_start = w.week_start
         ) booked ON TRUE
         LEFT JOIN LATERAL (
           SELECT COALESCE(SUM(LEAST(
             e.weekly_capacity / 5.0,
             GREATEST(
               COALESCE(l.hours_per_day, 0),
               COALESCE(h.hours_per_day, 0)
             )
           )), 0) AS hours
           FROM generate_series(
             w.week_start,
             w.week_start + 4,
             interval '1 day'
           ) days(day)
           LEFT JOIN LATERAL (
             SELECT MAX(hours_per_day) AS hours_per_day
             FROM leaves
             WHERE tenant_id = e.tenant_id
               AND employee_id = e.id
               AND status = 'approved'
               AND days.day::date BETWEEN start_date AND end_date
           ) l ON TRUE
           LEFT JOIN LATERAL (
             SELECT MAX(hours_per_day) AS hours_per_day
             FROM holidays
             WHERE tenant_id = e.tenant_id
               AND holiday_date = days.day::date
           ) h ON TRUE
           WHERE EXTRACT(ISODOW FROM days.day) BETWEEN 1 AND 5
         ) deduction ON TRUE
         WHERE e.tenant_id = $1
           AND ($6::integer[] IS NULL OR e.id = ANY($6::integer[]))
       ),
       availability AS (
         SELECT id,
                MIN(GREATEST(
                  weekly_capacity - deduction_hours - booked_hours, 0
                )) FILTER (WHERE in_window) AS min_free_hours,
                AVG(GREATEST(
                  weekly_capacity - deduction_hours - booked_hours, 0
                )) FILTER (WHERE in_window) AS avg_free_hours,
                COUNT(*) FILTER (WHERE in_window) AS window_weeks,
                json_agg(
                  GREATEST(
                    weekly_capacity - deduction_hours - booked_hours, 0
                  )::float8
                  ORDER BY week_start
                ) AS free_series,
                COALESCE(
                  json_agg(
                    json_build_object(
                      'week_start', TO_CHAR(week_start, 'YYYY-MM-DD'),
                      'weekly_capacity', weekly_capacity,
                      'booked_hours', booked_hours,
                      'deduction_hours', deduction_hours,
                      'free_hours', GREATEST(
                        weekly_capacity - deduction_hours - booked_hours, 0
                      )
                    ) ORDER BY week_start
                  ) FILTER (
                    WHERE in_window AND GREATEST(
                      weekly_capacity - deduction_hours - booked_hours, 0
                    ) <= 0
                  ),
                  '[]'::json
                ) AS zero_capacity_weeks
         FROM employee_week
         GROUP BY id
       )
       SELECT e.id, e.name, e.role, e.department, e.weekly_capacity,
              e.performance_rating, e.hourly_rate,
              COALESCE(a.min_free_hours, e.weekly_capacity) AS min_free_hours,
              COALESCE(a.avg_free_hours, e.weekly_capacity) AS avg_free_hours,
              COALESCE(a.zero_capacity_weeks, '[]'::json) AS zero_capacity_weeks,
              a.free_series, a.window_weeks,
              sk.detail AS skill_detail
       FROM employees e
       LEFT JOIN availability a ON a.id = e.id
       LEFT JOIN LATERAL (
         SELECT COALESCE(
           json_agg(
             json_build_object(
               'name', s.name,
               'required_level', rs.required_level,
               'employee_level', es.level,
               'years_experience', COALESCE(es.years_experience, 0)::float8,
               'certified', COALESCE(es.certified, false),
               'projects_done', COALESCE(es.projects_done, 0)
             ) ORDER BY s.name
           ),
           '[]'::json
         ) AS detail
         FROM requirement_skills rs
         JOIN skills s ON s.id = rs.skill_id
         LEFT JOIN employee_skills es
           ON es.employee_id = e.id
           AND es.skill_id = rs.skill_id
         WHERE rs.requirement_id = $2
       ) sk ON TRUE
       WHERE e.tenant_id = $1
       ORDER BY e.name`,
      [
        user.tenantId,
        requirementId,
        requirement.rows[0].delivery_start,
        requirement.rows[0].delivery_end,
        DELAY_BUFFER_WEEKS,
        null,          // $6 — optional employee-id filter (null = all tenant employees)
      ],
    )

    const rates = new Map<number, number | null>(
      rawRows.rows.map((row) => [
        Number(row.id),
        row.hourly_rate == null ? null : Number(row.hourly_rate),
      ]),
    )
    const knownRates = Array.from(rates.values()).filter(
      (rate): rate is number =>
        rate !== null && Number.isFinite(rate) && rate > 0,
    )
    const costRange = knownRates.length
      ? {
          min: Math.min(...knownRates),
          max: Math.max(...knownRates),
        }
      : null

    const scored = rawRows.rows.map((row) => scoreCandidate({
      id: Number(row.id),
      name: row.name,
      role: row.role,
      department: row.department,
      weekly_capacity: Number(row.weekly_capacity),
      min_free_hours: Number(row.min_free_hours),
      avg_free_hours: Number(row.avg_free_hours),
      performance_rating:
        row.performance_rating == null
          ? null
          : Number(row.performance_rating),
      hourly_rate: rates.get(Number(row.id)) ?? null,
      skill_detail: row.skill_detail ?? [],
    }, costRange, scoringWeights))

    const candidates = [...scored].sort(compareCandidates)

    const candidateById = new Map<number, ScoredCandidate>(
      candidates.map((candidate) => [candidate.id, candidate]),
    )

    const requiredNames: string[] = skills.rows.map((row) => row.name)
    const headcount = Number(requirement.rows[0].headcount)
    const budgetCap =
      requirement.rows[0].budget_cap == null
        ? null
        : Number(requirement.rows[0].budget_cap)

    /*
     * Rates are required data for cost-based recommendations.
     * Do not silently convert missing database values into real zero rates.
     */
    const skillRows = await client.query(
      `SELECT es.employee_id, s.name, es.level,
              es.years_experience, es.certified, es.projects_done
       FROM employee_skills es
       JOIN skills s ON s.id = es.skill_id
       JOIN employees e ON e.id = es.employee_id
       WHERE e.tenant_id = $1`,
      [user.tenantId],
    )

    const skillsByEmployee = new Map<number, Record<string, number>>()
    const skillMetaByEmployee = new Map<
      number,
      Record<string, { years: number; certified: boolean; projects: number }>
    >()

    for (const row of skillRows.rows) {
      const id = Number(row.employee_id)
      const entry = skillsByEmployee.get(id) ?? {}
      const skillName = String(row.name)

      entry[skillName] = Math.max(
        entry[skillName] ?? 0,
        levelToNum(row.level),
      )

      skillsByEmployee.set(id, entry)

      const meta = skillMetaByEmployee.get(id) ?? {}
      meta[skillName] = {
        years: Math.max(0, Number(row.years_experience) || 0),
        certified: row.certified === true,
        projects: Math.max(0, Number(row.projects_done) || 0),
      }
      skillMetaByEmployee.set(id, meta)
    }

    const windowWeeks = Number(rawRows.rows[0]?.window_weeks ?? 1) || 1

    /*
     * When a budget cap exists, employees with unknown hourly rates
     * are excluded from the solver input ONLY when at least some
     * employees have known rates. If every employee has a null rate
     * (e.g. rates haven't been configured yet) filtering would produce
     * an empty pool and always fail — in that case treat the budget
     * as advisory and pass all employees through.
     */
    const hasValidPositiveRate = (row: (typeof rawRows.rows)[number]) => {
      const rate = rates.get(Number(row.id))
      return rate != null && Number.isFinite(rate) && rate > 0
    }

    // Only filter out null-rate employees if the workspace has at least some
    // configured hourly rates. When NO employee has a rate (e.g. rates haven't
    // been entered yet) filtering produces an empty pool and always fails —
    // instead pass everyone through and let the solver treat budget as advisory.
    const anyRateConfigured = knownRates.length > 0

    const solverRows = (budgetCap == null || !anyRateConfigured)
      ? rawRows.rows
      : rawRows.rows.filter(hasValidPositiveRate)

    const missingRateEmployeeCount =
      (budgetCap == null || !anyRateConfigured)
        ? 0
        : rawRows.rows.filter((row) => !hasValidPositiveRate(row)).length

    const payload: SolverPayload = {
      employees: solverRows.map((row) => ({
        id: Number(row.id),
        name: row.name,
        role: row.role,
        hourly_rate: rates.get(Number(row.id)) ?? 0,
        weekly_capacity: Number(row.weekly_capacity) || 40,
        free_hours: ((row.free_series ?? []) as number[]).map(Number),
        skills: dedupeEmployeeSkills(skillsByEmployee.get(Number(row.id)) ?? {}),
        performance_rating:
          row.performance_rating == null
            ? null
            : Number(row.performance_rating),
        skill_meta: dedupeEmployeeSkillMeta(
          skillMetaByEmployee.get(Number(row.id)) ?? {},
        ),
      })),
      skills: dedupeRequiredSkills(
        skills.rows.map((row) => ({
          name: String(row.name).trim(),
          required_level: Math.max(1, levelToNum(row.required_level)),
        })),
      ),
      headcount,
      exact_headcount: constraints.exact_headcount,
      budget_cap: budgetCap,
      min_level: constraints.min_level,
      must_include: constraints.must_include,
      avoid: constraints.avoid,
      hours_per_week: constraints.hours_per_week,
      delivery_start: requirement.rows[0].delivery_start,
      delivery_end: requirement.rows[0].delivery_end,
      weeks: windowWeeks,
    }

    const solved = await callSolver(payload)

    let teams: Record<string, unknown>[] = []
    let feasible = false
    let infeasibility: unknown = null

    let solverInfo: {
      used: string
      ms: number | null
      reason?: string
    } = {
      used: 'fallback',
      ms: null,
    }

    const mapTeam = (team: SolverTeam, id: number) => {
      const members = team.member_ids
        .map((memberId) => candidateById.get(memberId))
        .filter(
          (member): member is ScoredCandidate => Boolean(member),
        )

      const costById = new Map(
        team.members.map((member) => [member.id, member]),
      )

      const allRatesKnown = team.member_ids.every((memberId) => {
        const rate = rates.get(memberId)
        return rate != null && Number.isFinite(rate) && rate > 0
      })

      return {
        id,
        member_ids: team.member_ids,
        members: members.map((member) => ({
          ...member,
          hourly_rate: rates.get(member.id) ?? null,
          planned_hours_per_week:
            costById.get(member.id)?.planned_hours_per_week ?? 0,
          cost: allRatesKnown
            ? costById.get(member.id)?.cost ?? 0
            : null,
          covers: costById.get(member.id)?.covers ?? [],
        })),
        score_breakdown: scoreBreakdownForTeam(members),
        score: team.score,
        coverage: team.coverage,
        missing_skills: team.missing_skills,
        min_free_hours: members.length
          ? Math.min(...members.map((member) => member.min_free_hours))
          : 0,
        available_member_count: team.members.filter(
          (member) => member.available,
        ).length,
        is_fully_available: team.members.every(
          (member) => member.available,
        ),
        is_fully_qualified: team.missing_skills.length === 0,
        reason: team.explanation.join('. ') + '.',
        explanation: team.explanation,
        cost: allRatesKnown ? team.cost : null,
        budget_cap: team.budget_cap,
        within_budget: allRatesKnown
          ? team.within_budget
          : false,
      }
    }

    if (solved.ok) {
      solverInfo = {
        used: 'cp-sat',
        ms: solved.data.solve_ms,
      }

      feasible = solved.data.status === 'feasible'

      if (feasible) {
        teams = solved.data.teams.map(
          (team) => mapTeam(team, team.rank),
        )
      } else {
        infeasibility = solved.data.infeasibility
        const nearest = solved.data.infeasibility?.nearest_team

        teams = nearest ? [mapTeam(nearest, 1)] : []
      }
    } else {
      /*
       * Fallback is for suggestions only.
       * It does not enforce budget, min_level, must_include,
       * requested weekly hours or all solver constraints.
       * Therefore it must NEVER report feasible=true.
       */
      solverInfo = {
        used: 'fallback',
        ms: null,
        reason: solved.reason,
      }

      console.warn(
        'Staffing solver unavailable, using suggestion-only fallback:',
        solved.reason,
      )

      const fallbackPool = candidates.filter(
        (candidate) => !constraints.avoid.includes(candidate.id),
      )

      teams = recommendTeams(
        fallbackPool,
        headcount,
        requiredNames,
      ) as unknown as Record<string, unknown>[]

      feasible = false
      infeasibility = {
        reason: 'Solver unavailable. Fallback teams are suggestions only and have not passed strict feasibility validation.',
      }
    }

    const requiredWeeklyHours = constraints.hours_per_week

    const eligibleCandidates = candidates.filter((candidate) => {
      if (!candidate.is_available) return false

      if (
        requiredWeeklyHours != null &&
        candidate.min_free_hours < requiredWeeklyHours
      ) {
        return false
      }

      if (constraints.avoid.includes(candidate.id)) return false

      if (
        constraints.must_include.length > 0 &&
        !constraints.must_include.includes(candidate.id)
      ) {
        // Must-include is a team-level constraint, not a candidate exclusion.
        // Do not remove other employees from the eligible count.
      }

      return true
    })

    const missingSkillReport = requiredNames.map((skill) => {
      const qualified = candidates.filter((candidate) =>
        candidate.covered_skills.includes(skill),
      )

      const available = qualified.filter((candidate) =>
        candidate.is_available &&
        (
          requiredWeeklyHours == null ||
          candidate.min_free_hours >= requiredWeeklyHours
        ) &&
        !constraints.avoid.includes(candidate.id),
      )

      return {
        skill,
        qualified_people: qualified.length,
        available_people: available.length,
        qualified_employee_names: qualified.map(
          (candidate) => candidate.name,
        ),
        available_employee_names: available.map(
          (candidate) => candidate.name,
        ),
      }
    }).filter((item) =>
      item.qualified_people === 0 ||
      item.available_people === 0,
    )

    const feasibility = {
      requested_headcount: headcount,
      available_people: eligibleCandidates.length,
      headcount_shortfall: Math.max(
        0,
        headcount - eligibleCandidates.length,
      ),
      missing_skills: missingSkillReport,
      missing_hourly_rate_people: missingRateEmployeeCount,
      feasible,
    }

    /*
     * Persist solver output without swallowing database failures.
     * A failed persistence operation now rolls back the request.
     */
    if (constraints.request_id) {
      await client.query(
        `DELETE FROM recommendation_result
         WHERE request_id = $1
           AND tenant_id = $2`,
        [constraints.request_id, user.tenantId],
      )

      for (const team of teams as PersistedTeam[]) {
        await client.query(
          `INSERT INTO recommendation_result
             (tenant_id, request_id, rank, status, score, cost,
              coverage, explanation, member_ids, solver, solve_ms)
           VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::integer[],$10,$11)`,
          [
            user.tenantId,
            constraints.request_id,
            team.id,
            solverInfo.used === 'fallback'
              ? 'fallback'
              : feasible
                ? 'feasible'
                : 'nearest_infeasible',
            team.score ?? null,
            team.cost ?? null,
            JSON.stringify(team.coverage ?? []),
            JSON.stringify(
              team.explanation ?? [team.reason ?? ''],
            ),
            team.member_ids,
            solverInfo.used,
            solverInfo.ms,
          ],
        )
      }
    }

    const responseTeams = canViewBudget
      ? teams
      : teams.map((team) => redactTeamCost(team))

    const responseCandidates = canViewBudget
      ? candidates
      : candidates.map((candidate) => {
          return {
            ...candidate,
            cost_score: undefined,
            score_breakdown: withoutCostPart(candidate.score_breakdown),
            reason: withoutCostMentions(candidate.reason),
          }
        })

    const responseFeasibility = canViewBudget
      ? feasibility
      : (() => {
          return Object.fromEntries(
            Object.entries(feasibility).filter(
              ([key]) => key !== 'missing_hourly_rate_people',
            ),
          )
        })()

    await client.query('COMMIT')

    return NextResponse.json({
      success: true,
      requirement: {
        ...requirement.rows[0],
        budget_cap: canViewBudget ? budgetCap : null,
        min_level: constraints.min_level,
        must_include: constraints.must_include,
        avoid: constraints.avoid,
        hours_per_week: constraints.hours_per_week,
      },
      skills: skills.rows,
      candidates: responseCandidates,
      teams: responseTeams,
      feasibility: responseFeasibility,
      infeasibility: canViewBudget ? infeasibility : null,
      solver: solverInfo,
      best_employee: responseCandidates[0] ?? null,
      scoring_weights: scoringWeights,
    })
  } catch (error) {
    unstable_rethrow(error)

    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error(
        'Team recommendations GET rollback error:',
        rollbackError,
      )
    })

    logApiError('Team recommendations GET error:', error)

    // Surface structured error details in development for easier debugging
    const isDev = process.env.NODE_ENV !== 'production'
    const detail = isDev && error instanceof Error
      ? { debug_message: error.message, debug_stack: error.stack?.split('\n').slice(0, 5) }
      : {}

    return NextResponse.json(
      {
        success: false,
        message: 'Failed to calculate recommendations',
        ...detail,
      },
      { status: 500 },
    )
  } finally {
    client.release()
  }

  })
}

export async function POST(request: NextRequest) {
  return withRequestTenant(request, async () => {
  const apiAuthorizationError = await authorizeApiRequest(
    request,
    'team_recommendations.assign',
  )
  if (apiAuthorizationError) return apiAuthorizationError

  if (!hasSameOrigin(request)) {
    return NextResponse.json(
      { message: 'Invalid request origin' },
      { status: 403 },
    )
  }

  const user = await getAuthUser(request)
  if (!user) {
    return NextResponse.json(
      { message: 'Authentication required' },
      { status: 401 },
    )
  }

  let body: unknown

  try {
    body = await request.json()
  } catch {
    return NextResponse.json(
      { message: 'Invalid JSON body' },
      { status: 400 },
    )
  }

  const validation = requirementSchema.safeParse(body)

  if (!validation.success) {
    return NextResponse.json(
      {
        message:
          validation.error.issues[0]?.message ||
          'Invalid team requirement',
        errors: validation.error.flatten(),
      },
      { status: 400 },
    )
  }

  const canViewBudget = await hasPermission(user, 'budget.view')

  if (!canViewBudget && validation.data.budget_cap !== null) {
    return NextResponse.json(
      { message: 'You do not have permission to set a budget cap' },
      { status: 403 },
    )
  }
  const client: PoolClient = await pool.connect()

  try {
    await client.query('BEGIN')
    await client.query(
      `SELECT set_config('app.tenant_id', $1, true)`,
      [String(user.tenantId)],
    )

    const value = validation.data
    const project = await client.query(
      `SELECT id
       FROM projects
       WHERE tenant_id = $1 AND id = $2`,
      [user.tenantId, value.project_id],
    )

    if (!project.rowCount) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'Project not found' },
        { status: 404 },
      )
    }

    const selectedSkills = await client.query(
      `SELECT id, name
       FROM skills
       WHERE LOWER(name) = ANY($1::text[])`,
      [value.skills.map((skill) => skill.name.toLowerCase())],
    )

    if (selectedSkills.rowCount !== value.skills.length) {
      await client.query('ROLLBACK')
      return NextResponse.json(
        { message: 'Select skills from the available skill catalog' },
        { status: 400 },
      )
    }

    const referenced = [
      ...new Set([
        ...value.must_include,
        ...value.avoid,
      ]),
    ]

    if (referenced.length) {
      const found = await client.query(
        `SELECT id
         FROM employees
         WHERE tenant_id = $1
           AND id = ANY($2::integer[])`,
        [user.tenantId, referenced],
      )

      if (found.rowCount !== referenced.length) {
        await client.query('ROLLBACK')
        return NextResponse.json(
          {
            message: 'Must-include / avoid employees must belong to this workspace',
          },
          { status: 400 },
        )
      }
    }

    const requirement = await client.query(
      `INSERT INTO team_requirements (tenant_id, project_id, headcount, budget_cap, delivery_start, delivery_end)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING id`, [user.tenantId, 
        value.project_id,
        value.headcount,
        value.budget_cap,
        value.delivery_start,
        value.delivery_end,
      ],
    )

    for (const skill of value.skills) {
      const match = selectedSkills.rows.find(
        (row) =>
          row.name.toLowerCase() === skill.name.toLowerCase(),
      )

      if (!match) {
        throw new Error(
          'Skill catalog entry disappeared while saving requirement',
        )
      }

      await client.query(
        `INSERT INTO requirement_skills
           (requirement_id, skill_id, required_level)
         VALUES ($1, $2, $3)`,
        [
          requirement.rows[0].id,
          match.id,
          skill.required_level,
        ],
      )
    }

    /*
     * These optimizer tables are part of the applied migration.
     * Do not silently save an incomplete requirement if these writes fail.
     */
    const saved = await client.query(
      `INSERT INTO recommendation_request
         (tenant_id, requirement_id, budget_cap, min_level,
          must_include, avoid, hours_per_week, created_by)
       VALUES ($1,$2,$3,$4,$5::integer[],$6::integer[],$7,$8)
       RETURNING id`,
      [
        user.tenantId,
        requirement.rows[0].id,
        value.budget_cap,
        value.min_level,
        value.must_include,
        value.avoid,
        value.hours_per_week,
        user.id ?? null,
      ],
    )

    for (const skill of value.skills) {
      const match = selectedSkills.rows.find(
        (row) =>
          row.name.toLowerCase() === skill.name.toLowerCase(),
      )

      if (!match) {
        throw new Error(
          'Skill catalog entry disappeared while saving optimizer skill',
        )
      }

      await client.query(
        `INSERT INTO recommendation_skill
           (tenant_id, request_id, skill_id, required_level_num)
         VALUES ($1,$2,$3,$4)`,
        [
          user.tenantId,
          saved.rows[0].id,
          match.id,
          Math.max(1, levelToNum(skill.required_level)),
        ],
      )
    }

    await client.query('COMMIT')

    return NextResponse.json(
      {
        success: true,
        requirement_id: String(requirement.rows[0].id),
        scoring_weights: value.scoring_weights
          ? parseWeights(value.scoring_weights)
          : DEFAULT_WEIGHTS,
      },
      { status: 201 },
    )
  } catch (error) {
    unstable_rethrow(error)

    await client.query('ROLLBACK').catch((rollbackError: unknown) => {
      console.error(
        'Team requirement rollback error:',
        rollbackError,
      )
    })

    logApiError('Team recommendations POST error:', error)

    return NextResponse.json(
      {
        success: false,
        message: 'Failed to save team requirement',
      },
      { status: 500 },
    )
  } finally {
    client.release()
  }

  })
}
