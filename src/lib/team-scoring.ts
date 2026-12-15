
export type RequiredSkillInput = {
  name: string
  required_level: string | null
  employee_level: string | null
}

export type RawCandidate = {
  id: number
  name: string
  role: string | null
  department: string | null
  weekly_capacity: number
  min_free_hours: number
  avg_free_hours: number
  skill_detail: RequiredSkillInput[]
}

export type SkillMatch = {
  name: string
  required_level: string
  employee_level: string | null
  status: 'met' | 'partial' | 'missing'
  points: number
}

export type ScoredCandidate = {
  id: number
  name: string
  role: string | null
  department: string | null
  weekly_capacity: number
  min_free_hours: number
  avg_free_hours: number
  is_available: boolean
  skill_score: number
  availability_score: number
  match_score: number
  required_skill_count: number
  covered_skill_count: number
  covered_skills: string[]
  missing_skills: string[]
  skill_matches: SkillMatch[]
  reason: string
}

export type TeamOption = {
  id: number
  member_ids: number[]
  members: ScoredCandidate[]
  score: number
  coverage: string[]
  missing_skills: string[]
  min_free_hours: number
  available_member_count: number
  is_fully_available: boolean
  is_fully_qualified: boolean
  reason: string
}

const SKILL_WEIGHT = 60
const AVAILABILITY_WEIGHT = 40

/**
 * Keep this mapping consistent with solver-service/app/model.py
 * Junior = 1, Mid = 3, Senior = 4, Advanced/Expert/Lead = 5.
 * Unknown levels return 0 and are never treated as qualified.
 */
export function levelRank(level: string | null | undefined): number {
  const normalized = String(level ?? '').trim().toLowerCase()

  const levels: Record<string, number> = {
    junior: 1,
    mid: 3,
    senior: 4,
    advanced: 5,
    expert: 5,
    lead: 5,
    '1': 1,
    '2': 2,
    '3': 3,
    '4': 4,
    '5': 5,
  }

  return levels[normalized] ?? 0
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

export function scoreCandidate(raw: RawCandidate): ScoredCandidate {
  const matches: SkillMatch[] = raw.skill_detail.map((skill) => {
    const have = levelRank(skill.employee_level)
    const need = levelRank(skill.required_level ?? 'Junior')

    let status: SkillMatch['status'] = 'missing'
    let points = 0

    if (have > 0 && need > 0 && have >= need) {
      status = 'met'
      points = 1
    } else if (have > 0 && need > 0 && need - have === 1) {
      status = 'partial'
      points = 0.5
    } else if (have > 0 && need > 0) {
      status = 'partial'
      points = 0.25
    }

    return {
      name: skill.name,
      required_level: skill.required_level ?? 'Junior',
      employee_level: skill.employee_level,
      status,
      points,
    }
  })

  const required = matches.length

  const skillScore =
    required === 0
      ? SKILL_WEIGHT
      : (matches.reduce((sum, match) => sum + match.points, 0) / required) *
        SKILL_WEIGHT

  const capacity = raw.weekly_capacity > 0 ? raw.weekly_capacity : 40

  const minRatio = Math.max(
    0,
    Math.min(1, raw.min_free_hours / capacity),
  )

  const avgRatio = Math.max(
    0,
    Math.min(1, raw.avg_free_hours / capacity),
  )

  // A candidate with zero free hours in any delivery week
  // is not considered fully available.
  const isAvailable = raw.min_free_hours > 0

  const availabilityScore =
    (minRatio * 0.5 + avgRatio * 0.5) * AVAILABILITY_WEIGHT

  const matchScore = Math.round(skillScore + availabilityScore)

  const covered = matches
    .filter((match) => match.status === 'met')
    .map((match) => match.name)

  const missing = matches
    .filter((match) => match.status !== 'met')
    .map((match) => match.name)

  const parts: string[] = []

  if (required === 0) {
    parts.push('No specific skills were required')
  } else {
    parts.push(
      `Fully meets ${covered.length} of ${required} required skills`,
    )
  }

  if (!isAvailable) {
    parts.push(
      `Has ${round1(raw.avg_free_hours)}h free on average, but at least one delivery week has no free capacity`,
    )
  } else {
    parts.push(
      `Has at least ${round1(raw.min_free_hours)}h free every week`,
    )
  }

  parts.push(
    `Score ${matchScore}/100: skills ${round1(skillScore)}/${SKILL_WEIGHT}, availability ${round1(availabilityScore)}/${AVAILABILITY_WEIGHT}`,
  )

  return {
    id: raw.id,
    name: raw.name,
    role: raw.role,
    department: raw.department,
    weekly_capacity: raw.weekly_capacity,
    min_free_hours: raw.min_free_hours,
    avg_free_hours: raw.avg_free_hours,
    is_available: isAvailable,
    skill_score: round1(skillScore),
    availability_score: round1(availabilityScore),
    match_score: matchScore,
    required_skill_count: required,
    covered_skill_count: covered.length,
    covered_skills: covered,
    missing_skills: missing,
    skill_matches: matches,
    reason: parts.join('. ') + '.',
  }
}

type TeamState = {
  members: ScoredCandidate[]
  nextIndex: number
  covered: Set<string>
}

function stateScore(
  state: TeamState,
  requiredSkills: string[],
): number {
  const coverage = requiredSkills.length
    ? (state.covered.size / requiredSkills.length) * 60
    : 60

  const avgFit =
    state.members.reduce(
      (sum, member) => sum + member.match_score,
      0,
    ) / Math.max(1, state.members.length)

  const avgAvailability =
    state.members.reduce(
      (sum, member) => sum + member.availability_score,
      0,
    ) / Math.max(1, state.members.length)

  return coverage + avgFit * 0.3 + avgAvailability * 0.1
}

function compareStates(
  a: TeamState,
  b: TeamState,
  requiredSkills: string[],
): number {
  return (
    stateScore(b, requiredSkills) - stateScore(a, requiredSkills) ||
    b.covered.size - a.covered.size ||
    a.members
      .map((member) => member.id)
      .join(',')
      .localeCompare(
        b.members.map((member) => member.id).join(','),
      )
  )
}

function buildTopCombinations(
  candidates: ScoredCandidate[],
  headcount: number,
  requiredSkills: string[],
  limit: number,
): ScoredCandidate[][] {
  const beamWidth =
    candidates.length <= 24 && headcount <= 6
      ? Number.POSITIVE_INFINITY
      : 1500

  let beam: TeamState[] = [
    {
      members: [],
      nextIndex: 0,
      covered: new Set<string>(),
    },
  ]

  for (let depth = 0; depth < headcount; depth++) {
    const expanded: TeamState[] = []

    for (const state of beam) {
      const last = candidates.length - (headcount - depth)

      for (let index = state.nextIndex; index <= last; index++) {
        const member = candidates[index]
        const covered = new Set(state.covered)

        for (const skill of member.covered_skills) {
          if (requiredSkills.includes(skill)) {
            covered.add(skill)
          }
        }

        expanded.push({
          members: [...state.members, member],
          nextIndex: index + 1,
          covered,
        })
      }
    }

    expanded.sort((a, b) =>
      compareStates(a, b, requiredSkills),
    )

    beam = Number.isFinite(beamWidth)
      ? expanded.slice(0, beamWidth)
      : expanded

    if (!beam.length) break
  }

  return beam
    .sort((a, b) => compareStates(a, b, requiredSkills))
    .slice(0, Math.max(limit * 12, limit))
    .map((state) => state.members)
}

/**
 * Ranks candidate teams and returns the strongest options first.
 *
 * IMPORTANT:
 * This is a ranking heuristic, not the final feasibility validator.
 * The solver and assignment API must enforce exact headcount,
 * required skills, weekly capacity, budget and other constraints.
 */
export function recommendTeams(
  candidates: ScoredCandidate[],
  headcount: number,
  requiredSkills: string[],
  maxOptions = 3,
): TeamOption[] {
  if (
    !Number.isInteger(headcount) ||
    headcount < 1 ||
    candidates.length < headcount ||
    !Number.isInteger(maxOptions) ||
    maxOptions < 1
  ) {
    return []
  }

  const rankedCandidates = [...candidates].sort(
    (a, b) =>
      b.match_score - a.match_score ||
      b.min_free_hours - a.min_free_hours ||
      b.avg_free_hours - a.avg_free_hours ||
      a.name.localeCompare(b.name) ||
      a.id - b.id,
  )

  const combinations = buildTopCombinations(
    rankedCandidates,
    headcount,
    requiredSkills,
    maxOptions,
  )

  const options: TeamOption[] = []
  const seen = new Set<string>()

  for (const members of combinations) {
    const key = members
      .map((member) => member.id)
      .sort((a, b) => a - b)
      .join(',')

    if (seen.has(key)) continue
    seen.add(key)

    const coverage = requiredSkills.filter((skill) =>
      members.some((member) =>
        member.covered_skills.includes(skill),
      ),
    )

    const missing = requiredSkills.filter(
      (skill) => !coverage.includes(skill),
    )

    const minFree = Math.min(
      ...members.map((member) => member.min_free_hours),
    )

    const availableCount = members.filter(
      (member) =>
        member.is_available && member.min_free_hours > 0,
    ).length

    const fullyAvailable = availableCount === headcount
    const fullyQualified = missing.length === 0

    const score = Math.round(
      members.reduce(
        (sum, member) => sum + member.match_score,
        0,
      ) / members.length,
    )

    const reasons = [
      `Team covers ${coverage.length} of ${requiredSkills.length} required skills`,
      fullyAvailable
        ? `All ${headcount} members have free capacity in every delivery week`
        : `${headcount - availableCount} member(s) have at least one week with no free capacity`,
      fullyQualified
        ? 'All required skills are covered'
        : `Skill gaps: ${missing.join(', ')}`,
      `Average team match score ${score}/100`,
    ]

    options.push({
      id: options.length + 1,
      member_ids: members.map((member) => member.id),
      members,
      score,
      coverage,
      missing_skills: missing,
      min_free_hours: minFree,
      available_member_count: availableCount,
      is_fully_available: fullyAvailable,
      is_fully_qualified: fullyQualified,
      reason: reasons.join('. ') + '.',
    })

    if (options.length >= maxOptions) break
  }

  return options.map((option, index) => ({
    ...option,
    id: index + 1,
  }))
}
