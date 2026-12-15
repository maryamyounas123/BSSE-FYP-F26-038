
export type RequiredSkillInput = {
  name: string
  required_level: string | null
  employee_level: string | null
  years_experience?: number | null
  certified?: boolean | null
  projects_done?: number | null
}

export type RawCandidate = {
  id: number
  name: string
  role: string | null
  department: string | null
  weekly_capacity: number
  min_free_hours: number
  avg_free_hours: number
  performance_rating?: number | null
  hourly_rate?: number | null
  skill_detail: RequiredSkillInput[]
}

export type ScorePart = {
  earned: number
  max: number
}

export type ScoreBreakdown = {
  skills: ScorePart
  availability: ScorePart
  experience: ScorePart
  performance: ScorePart
  cost: ScorePart
  bonus: ScorePart
  domain_fit: ScorePart
  delivery_reliability: ScorePart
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
  performance_rating: number | null
  is_available: boolean
  skill_score: number
  availability_score: number
  experience_score: number
  performance_score: number
  cost_score: number
  bonus_score: number
  domain_fit_score: number
  delivery_reliability_score: number
  match_score: number
  score_breakdown: ScoreBreakdown
  required_skill_count: number
  covered_skill_count: number
  covered_skills: string[]
  missing_skills: string[]
  skill_matches: SkillMatch[]
  reason: string
  /** Structured highlights used for the explainable UI chips */
  highlights: CandidateHighlight[]
}

export type TeamOption = {
  id: number
  member_ids: number[]
  members: ScoredCandidate[]
  score: number
  score_breakdown: ScoreBreakdown
  coverage: string[]
  missing_skills: string[]
  min_free_hours: number
  available_member_count: number
  is_fully_available: boolean
  is_fully_qualified: boolean
  reason: string
}

// ---------------------------------------------------------------------------
// Scoring weights & presets
// ---------------------------------------------------------------------------

/**
 * Relative weights for each scoring component.
 * Values are proportional — they are normalised to sum to 100 internally,
 * so raw numbers only express emphasis ratios.
 */
export type ScoringWeights = {
  skills: number
  availability: number
  experience: number
  performance: number
  cost: number
  bonus: number
  domain_fit: number
  delivery_reliability: number
}

export type ScoringPreset =
  | 'balanced'
  | 'cost_optimized'
  | 'fastest'
  | 'skill_first'

export const SCORING_PRESETS: Record<
  ScoringPreset,
  { label: string; description: string; weights: ScoringWeights }
> = {
  balanced: {
    label: 'Balanced',
    description: 'Equal emphasis on skills, availability, experience, performance, domain fit and delivery reliability.',
    weights: { skills: 35, availability: 15, experience: 12, performance: 8, cost: 8, bonus: 5, domain_fit: 10, delivery_reliability: 7 },
  },
  cost_optimized: {
    label: 'Cost-Optimised',
    description: 'Prioritises lower hourly rates while maintaining skill coverage and reliable delivery.',
    weights: { skills: 25, availability: 12, experience: 8, performance: 4, cost: 32, bonus: 4, domain_fit: 8, delivery_reliability: 7 },
  },
  fastest: {
    label: 'Fastest / Low-Risk',
    description: 'Maximises availability, delivery reliability and domain experience to minimise risk.',
    weights: { skills: 25, availability: 28, experience: 10, performance: 10, cost: 0, bonus: 4, domain_fit: 12, delivery_reliability: 11 },
  },
  skill_first: {
    label: 'Skill-First',
    description: 'Strongest skill match wins; domain fit and reliability break ties.',
    weights: { skills: 55, availability: 10, experience: 8, performance: 4, cost: 4, bonus: 4, domain_fit: 8, delivery_reliability: 7 },
  },
}

export const DEFAULT_WEIGHTS: ScoringWeights =
  SCORING_PRESETS.balanced.weights

/** Normalise raw weight values to sum to exactly 100. */
function normaliseWeights(raw: ScoringWeights): ScoringWeights {
  const total =
    raw.skills +
    raw.availability +
    raw.experience +
    raw.performance +
    raw.cost +
    raw.bonus +
    raw.domain_fit +
    raw.delivery_reliability
  if (total <= 0) return DEFAULT_WEIGHTS
  const scale = 100 / total
  return {
    skills: raw.skills * scale,
    availability: raw.availability * scale,
    experience: raw.experience * scale,
    performance: raw.performance * scale,
    cost: raw.cost * scale,
    bonus: raw.bonus * scale,
    domain_fit: raw.domain_fit * scale,
    delivery_reliability: raw.delivery_reliability * scale,
  }
}

/** Validate and coerce a weight config from an untrusted source.
 *  Backwards-compatible: old URLs/requests that omit domain_fit or
 *  delivery_reliability get 0 for those keys and are renormalised. */
export function parseWeights(value: unknown): ScoringWeights {
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value)
  ) {
    return DEFAULT_WEIGHTS
  }

  const rec = value as Record<string, unknown>
  const keys: (keyof ScoringWeights)[] = [
    'skills',
    'availability',
    'experience',
    'performance',
    'cost',
    'bonus',
    'domain_fit',
    'delivery_reliability',
  ]

  const parsed: Partial<ScoringWeights> = {}

  for (const key of keys) {
    // Missing keys from old payloads default to 0 (backwards-compatible)
    if (!(key in rec)) {
      parsed[key] = 0
      continue
    }
    const raw = Number(rec[key])
    if (!Number.isFinite(raw) || raw < 0 || raw > 100) return DEFAULT_WEIGHTS
    parsed[key] = raw
  }

  return normaliseWeights(parsed as ScoringWeights)
}

// ---------------------------------------------------------------------------
// Candidate highlights — structured tags for explainable UI
// ---------------------------------------------------------------------------

export type HighlightKind =
  | 'skill_match'           // covered all required skills
  | 'skill_gap'             // missing one or more required skills
  | 'available'             // has capacity every delivery week
  | 'capacity_risk'         // zero free hours in at least one week
  | 'experienced'           // ≥ 4 avg years across required skills
  | 'certified'             // holds a certification for ≥ 1 required skill
  | 'high_performer'        // performance_rating ≥ 4
  | 'budget_fit'            // cost score in top-third of range
  | 'budget_risk'           // cost score in bottom-third and cost weight > 0
  | 'overqualified'         // employee level significantly above required
  | 'domain_fit'            // strong domain / department alignment with the project
  | 'domain_mismatch'       // department clearly outside the project's domain
  | 'reliable_delivery'     // derived reliability score is high
  | 'delivery_risk'         // derived reliability score is low

export type CandidateHighlight = {
  kind: HighlightKind
  label: string
  /** positive = good, negative = warning, neutral = informational */
  sentiment: 'positive' | 'negative' | 'neutral'
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

/**
 * Keep this mapping consistent with solver-service/app/model.py
 * Junior = 1, Mid = 3, Senior = 4, Advanced/Expert/Lead = 5.
 * Unknown levels return 0 and are never treated as qualified.
 */
export function levelRank(level: string | null | undefined): number {
  const normalized = String(level ?? '').trim().toLowerCase()

  const levels: Record<string, number> = {
    junior: 1,
    beginner: 1,
    working: 2,
    mid: 3,
    intermediate: 3,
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

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}

// ---------------------------------------------------------------------------
// Domain-fit scoring
// ---------------------------------------------------------------------------

/**
 * Map broad project-domain keywords (extracted from required skill names and
 * the project's existing department/role context) to canonical domain buckets.
 * A candidate's department is then matched against that bucket.
 *
 * This is entirely derived from existing data — no new DB columns required.
 */
const DOMAIN_KEYWORDS: { keywords: string[]; departments: string[] }[] = [
  {
    keywords: ['frontend', 'react', 'vue', 'angular', 'css', 'html', 'ui', 'ux', 'design', 'figma'],
    departments: ['engineering', 'design', 'frontend'],
  },
  {
    keywords: ['backend', 'api', 'node', 'python', 'java', 'django', 'spring', 'database', 'sql', 'postgres'],
    departments: ['engineering', 'data', 'backend'],
  },
  {
    keywords: ['devops', 'cloud', 'aws', 'azure', 'kubernetes', 'docker', 'ci', 'cd', 'infrastructure'],
    departments: ['infrastructure', 'engineering', 'devops'],
  },
  {
    keywords: ['data', 'analytics', 'ml', 'machine learning', 'ai', 'etl', 'pandas', 'spark'],
    departments: ['data', 'engineering'],
  },
  {
    keywords: ['qa', 'testing', 'selenium', 'cypress', 'automation', 'quality'],
    departments: ['quality assurance', 'engineering'],
  },
  {
    keywords: ['product', 'scrum', 'agile', 'owner', 'roadmap', 'backlog'],
    departments: ['product', 'delivery'],
  },
  {
    keywords: ['project', 'delivery', 'coordination', 'planning', 'manager'],
    departments: ['delivery', 'product'],
  },
  {
    keywords: ['security', 'pen', 'audit', 'compliance', 'vulnerability'],
    departments: ['infrastructure', 'engineering'],
  },
  {
    keywords: ['finance', 'accounting', 'budget', 'payroll', 'erp'],
    departments: ['finance', 'human resources & operations'],
  },
  {
    keywords: ['hr', 'recruitment', 'hiring', 'people', 'operations'],
    departments: ['human resources & operations'],
  },
  {
    keywords: ['mobile', 'ios', 'android', 'react native', 'flutter'],
    departments: ['engineering'],
  },
]

/**
 * Returns a 0–1 domain-fit score for a candidate given the required skill
 * names.  Higher means the candidate's department aligns more closely with
 * the project's implied domain.
 *
 * Falls back gracefully when department is null or no skills are present.
 */
export function computeDomainFit(
  candidateDepartment: string | null,
  requiredSkillNames: string[],
): number {
  if (!candidateDepartment || requiredSkillNames.length === 0) return 0.5

  const dept = candidateDepartment.trim().toLowerCase()

  // Identify which domain buckets the required skills point to
  const domainScores: number[] = []

  for (const skillName of requiredSkillNames) {
    const skill = skillName.trim().toLowerCase()
    for (const bucket of DOMAIN_KEYWORDS) {
      const keywordMatch = bucket.keywords.some(
        (kw) => skill.includes(kw) || kw.includes(skill),
      )
      if (keywordMatch) {
        const deptMatch = bucket.departments.some(
          (d) => dept.includes(d) || d.includes(dept),
        )
        domainScores.push(deptMatch ? 1 : 0)
      }
    }
  }

  if (domainScores.length === 0) return 0.5  // no domain signal — neutral

  return domainScores.reduce((s, v) => s + v, 0) / domainScores.length
}

// ---------------------------------------------------------------------------
// Delivery-reliability scoring
// ---------------------------------------------------------------------------

/**
 * Derives a 0–1 delivery reliability estimate from existing candidate fields.
 *
 * Sources used (all already on RawCandidate / skill_detail):
 *   - performance_rating  (1–5)        → primary signal
 *   - avg certified skills ratio        → proxy for thoroughness
 *   - projects_done per skill           → volume of completed work
 *   - skill level gap (over-qualified)  → senior contributors finish faster
 *
 * No new database columns are required.
 */
export function computeDeliveryReliability(
  performanceRating: number | null,
  skillDetail: RequiredSkillInput[],
): number {
  type Sig = { value: number; weight: number }
  const signals: Sig[] = []

  // 1. Performance rating (weight 0.55) — strongest signal
  if (
    typeof performanceRating === 'number' &&
    Number.isFinite(performanceRating) &&
    performanceRating >= 1 &&
    performanceRating <= 5
  ) {
    signals.push({ value: (performanceRating - 1) / 4, weight: 0.55 })
  } else {
    // No rating — apply a slight penalty rather than a neutral assumption,
    // because missing data correlates with not having been reviewed yet.
    signals.push({ value: 0.4, weight: 0.55 })
  }

  // 2. Certified skill ratio (weight 0.20) — certified → lower rework risk
  const certified = skillDetail.filter((s) => s.certified === true).length
  const certRatio = skillDetail.length > 0 ? certified / skillDetail.length : 0
  signals.push({ value: certRatio, weight: 0.20 })

  // 3. Avg projects done per required skill (weight 0.15) — delivery history
  const avgProjects =
    skillDetail.length > 0
      ? skillDetail.reduce(
          (sum, s) =>
            sum +
            (typeof s.projects_done === 'number' && Number.isFinite(s.projects_done)
              ? clamp(s.projects_done, 0, 10) / 10
              : 0),
          0,
        ) / skillDetail.length
      : 0
  signals.push({ value: avgProjects, weight: 0.15 })

  // 4. Senior-level gap bonus (weight 0.10) — overqualified people finish early
  const overQualRatio =
    skillDetail.length > 0
      ? skillDetail.filter(
          (s) =>
            levelRank(s.employee_level) > 0 &&
            levelRank(s.required_level) > 0 &&
            levelRank(s.employee_level) - levelRank(s.required_level) >= 1,
        ).length / skillDetail.length
      : 0
  signals.push({ value: overQualRatio, weight: 0.10 })

  const totalWeight = signals.reduce((s, sig) => s + sig.weight, 0)
  return totalWeight > 0
    ? signals.reduce((s, sig) => s + sig.value * sig.weight, 0) / totalWeight
    : 0.5
}

// ---------------------------------------------------------------------------
// Core scoring
// ---------------------------------------------------------------------------

export function scoreCandidate(
  raw: RawCandidate,
  costRange?: { min: number; max: number } | null,
  weights: ScoringWeights = DEFAULT_WEIGHTS,
): ScoredCandidate {
  const W = normaliseWeights(weights)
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
  const rateValue = raw.hourly_rate
  const knownRate =
    typeof rateValue === 'number' &&
    Number.isFinite(rateValue) &&
    rateValue > 0
      ? rateValue
      : null
  const hasKnownRates = costRange !== null && costRange !== undefined
  // When cost component has zero weight or no rates, redistribute that
  // weight proportionally across the remaining components.
  const effectiveSkillWeight =
    hasKnownRates && W.cost > 0
      ? W.skills
      : W.skills + W.cost

  const skillScore =
    required === 0
      ? effectiveSkillWeight
      : (matches.reduce((sum, match) => sum + match.points, 0) / required) *
        effectiveSkillWeight

  const capacity = raw.weekly_capacity > 0 ? raw.weekly_capacity : 40

  const minRatio = Math.max(
    0,
    Math.min(1, raw.min_free_hours / capacity),
  )

  const avgRatio = Math.max(
    0,
    Math.min(1, raw.avg_free_hours / capacity),
  )

  const isAvailable = raw.min_free_hours > 0

  const availabilityScore = (minRatio * 0.5 + avgRatio * 0.5) * W.availability

  const experiencePerSkill = raw.skill_detail.map((skill) => {
    const years =
      typeof skill.years_experience === 'number' &&
      Number.isFinite(skill.years_experience)
        ? clamp(skill.years_experience ?? 0, 0, 8) / 8
        : 0
    const projects =
      typeof skill.projects_done === 'number' &&
      Number.isFinite(skill.projects_done)
        ? clamp(skill.projects_done ?? 0, 0, 10) / 10
        : 0
    const certified = skill.certified === true ? 1 : 0
    return years * 0.65 + projects * 0.25 + certified * 0.1
  })

  const experienceScore = required
    ? (experiencePerSkill.reduce((sum, value) => sum + value, 0) /
        required) *
      W.experience
    : 0

  const averageExperienceYears = required
    ? raw.skill_detail.reduce(
        (sum, skill) =>
          sum +
          (typeof skill.years_experience === 'number' &&
          Number.isFinite(skill.years_experience)
            ? clamp(skill.years_experience ?? 0, 0, 8)
            : 0),
        0,
      ) / required
    : 0

  const ratingValue = raw.performance_rating
  const performanceRating =
    typeof ratingValue === 'number' &&
    Number.isFinite(ratingValue) &&
    ratingValue >= 1 &&
    ratingValue <= 5
      ? ratingValue
      : null

  const performanceScore =
    performanceRating === null
      ? 0
      : (performanceRating / 5) * W.performance

  const costScore =
    costRange == null || knownRate === null || W.cost === 0
      ? 0
      : costRange.min === costRange.max
        ? W.cost / 2
        : ((costRange.max - knownRate) / (costRange.max - costRange.min)) *
          W.cost

  const bonusScore = Math.min(
    W.bonus,
    raw.skill_detail.reduce((sum, skill, index) => {
      if (matches[index]?.status !== 'met') return sum
      return (
        sum +
        Math.max(
          0,
          levelRank(skill.employee_level) -
            levelRank(skill.required_level),
        )
      )
    }, 0),
  )

  // ── Domain fit ──────────────────────────────────────────────────────────
  const requiredSkillNames = raw.skill_detail.map((s) => s.name)
  const domainFitRatio = computeDomainFit(raw.department, requiredSkillNames)
  const domainFitScore = domainFitRatio * W.domain_fit

  // ── Delivery reliability ─────────────────────────────────────────────────
  const reliabilityRatio = computeDeliveryReliability(
    performanceRating,
    raw.skill_detail,
  )
  const deliveryReliabilityScore = reliabilityRatio * W.delivery_reliability

  const scoreBreakdown: ScoreBreakdown = {
    skills: {
      earned: round1(skillScore),
      max: round1(effectiveSkillWeight),
    },
    availability: {
      earned: round1(availabilityScore),
      max: round1(W.availability),
    },
    experience: {
      earned: round1(experienceScore),
      max: round1(W.experience),
    },
    performance: {
      earned: round1(performanceScore),
      max: round1(W.performance),
    },
    cost: {
      earned: round1(costScore),
      max: hasKnownRates && W.cost > 0 ? round1(W.cost) : 0,
    },
    bonus: {
      earned: round1(bonusScore),
      max: round1(W.bonus),
    },
    domain_fit: {
      earned: round1(domainFitScore),
      max: round1(W.domain_fit),
    },
    delivery_reliability: {
      earned: round1(deliveryReliabilityScore),
      max: round1(W.delivery_reliability),
    },
  }

  const matchScore = Math.round(
    Object.values(scoreBreakdown).reduce(
      (sum, part) => sum + part.earned,
      0,
    ),
  )

  const covered = matches
    .filter((match) => match.status === 'met')
    .map((match) => match.name)

  const missing = matches
    .filter((match) => match.status !== 'met')
    .map((match) => match.name)

  // --- build reason text ---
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
    `Experience averages ${round1(averageExperienceYears)} years across required skills`,
  )
  parts.push(
    performanceRating === null
      ? 'No performance rating recorded'
      : `Performance rating ${round1(performanceRating)}/5`,
  )
  parts.push(
    hasKnownRates && W.cost > 0
      ? `Cost efficiency ${round1(costScore)}/${round1(W.cost)}`
      : 'Cost scoring skipped',
  )
  parts.push(`Score ${matchScore}/100`)

  // --- structured highlights for UI ---
  const highlights: CandidateHighlight[] = []

  if (required > 0 && covered.length === required) {
    highlights.push({ kind: 'skill_match', label: `All ${required} skills matched`, sentiment: 'positive' })
  } else if (required > 0 && covered.length > 0) {
    highlights.push({ kind: 'skill_match', label: `${covered.length}/${required} skills matched`, sentiment: 'neutral' })
  }
  if (missing.length > 0) {
    highlights.push({ kind: 'skill_gap', label: `Missing: ${missing.slice(0, 2).join(', ')}${missing.length > 2 ? ` +${missing.length - 2}` : ''}`, sentiment: 'negative' })
  }
  if (isAvailable) {
    highlights.push({ kind: 'available', label: `${round1(raw.min_free_hours)}h free every week`, sentiment: 'positive' })
  } else {
    highlights.push({ kind: 'capacity_risk', label: 'Capacity gap in delivery window', sentiment: 'negative' })
  }
  if (averageExperienceYears >= 4) {
    highlights.push({ kind: 'experienced', label: `${round1(averageExperienceYears)}y avg experience`, sentiment: 'positive' })
  } else if (averageExperienceYears > 0) {
    highlights.push({ kind: 'experienced', label: `${round1(averageExperienceYears)}y avg experience`, sentiment: 'neutral' })
  }
  const hasCertification = raw.skill_detail.some((s) => s.certified === true)
  if (hasCertification) {
    highlights.push({ kind: 'certified', label: 'Holds certification', sentiment: 'positive' })
  }
  if (performanceRating !== null && performanceRating >= 4) {
    highlights.push({ kind: 'high_performer', label: `Rated ${round1(performanceRating)}/5`, sentiment: 'positive' })
  } else if (performanceRating !== null) {
    highlights.push({ kind: 'high_performer', label: `Rated ${round1(performanceRating)}/5`, sentiment: 'neutral' })
  }
  if (hasKnownRates && W.cost > 0 && costScore >= W.cost * 0.67) {
    highlights.push({ kind: 'budget_fit', label: 'Cost-efficient', sentiment: 'positive' })
  } else if (hasKnownRates && W.cost > 0 && costScore < W.cost * 0.33) {
    highlights.push({ kind: 'budget_risk', label: 'Higher rate', sentiment: 'negative' })
  }
  const overqualifiedCount = raw.skill_detail.filter(
    (skill, index) =>
      matches[index]?.status === 'met' &&
      levelRank(skill.employee_level) - levelRank(skill.required_level) >= 2,
  ).length
  if (overqualifiedCount > 0) {
    highlights.push({ kind: 'overqualified', label: `Overqualified on ${overqualifiedCount} skill${overqualifiedCount > 1 ? 's' : ''}`, sentiment: 'neutral' })
  }

  // Domain fit highlight
  if (domainFitRatio >= 0.75) {
    highlights.push({ kind: 'domain_fit', label: 'Strong domain fit', sentiment: 'positive' })
  } else if (domainFitRatio >= 0.4) {
    highlights.push({ kind: 'domain_fit', label: 'Partial domain fit', sentiment: 'neutral' })
  } else if (W.domain_fit > 0 && requiredSkillNames.length > 0) {
    highlights.push({ kind: 'domain_mismatch', label: 'Domain mismatch', sentiment: 'negative' })
  }

  // Delivery reliability highlight
  if (reliabilityRatio >= 0.75) {
    highlights.push({ kind: 'reliable_delivery', label: 'Reliable delivery', sentiment: 'positive' })
  } else if (reliabilityRatio >= 0.5) {
    highlights.push({ kind: 'reliable_delivery', label: `Reliability ${Math.round(reliabilityRatio * 100)}%`, sentiment: 'neutral' })
  } else if (W.delivery_reliability > 0) {
    highlights.push({ kind: 'delivery_risk', label: 'Delivery risk', sentiment: 'negative' })
  }

  return {
    id: raw.id,
    name: raw.name,
    role: raw.role,
    department: raw.department,
    weekly_capacity: raw.weekly_capacity,
    min_free_hours: raw.min_free_hours,
    avg_free_hours: raw.avg_free_hours,
    performance_rating: performanceRating,
    is_available: isAvailable,
    skill_score: round1(skillScore),
    availability_score: round1(availabilityScore),
    experience_score: experienceScore,
    performance_score: performanceScore,
    cost_score: costScore,
    bonus_score: bonusScore,
    domain_fit_score: round1(domainFitScore),
    delivery_reliability_score: round1(deliveryReliabilityScore),
    match_score: matchScore,
    score_breakdown: scoreBreakdown,
    required_skill_count: required,
    covered_skill_count: covered.length,
    covered_skills: covered,
    missing_skills: missing,
    skill_matches: matches,
    reason: parts.join('. ') + '.',
    highlights,
  }
}

export function scoreBreakdownForTeam(
  members: ScoredCandidate[],
): ScoreBreakdown {
  const count = Math.max(1, members.length)
  const average = (part: keyof ScoreBreakdown): ScorePart => ({
    earned: round1(
      members.reduce(
        (sum, member) => sum + member.score_breakdown[part].earned,
        0,
      ) / count,
    ),
    max: round1(
      members.reduce(
        (sum, member) => sum + member.score_breakdown[part].max,
        0,
      ) / count,
    ),
  })

  return {
    skills: average('skills'),
    availability: average('availability'),
    experience: average('experience'),
    performance: average('performance'),
    cost: average('cost'),
    bonus: average('bonus'),
    domain_fit: average('domain_fit'),
    delivery_reliability: average('delivery_reliability'),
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
    ? (state.covered.size / requiredSkills.length) * 35
    : 35
  const avgFit =
    state.members.reduce(
      (sum, member) =>
        sum +
        Object.values(member.score_breakdown).reduce(
          (partSum, part) => partSum + part.earned,
          0,
        ),
      0,
    ) / Math.max(1, state.members.length)

  return coverage + avgFit * 0.65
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
      .localeCompare(b.members.map((member) => member.id).join(','))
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

    expanded.sort((a, b) => compareStates(a, b, requiredSkills))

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

  const rankedCandidates = [...candidates].sort(compareCandidates)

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
      members.some((member) => member.covered_skills.includes(skill)),
    )

    const missing = requiredSkills.filter(
      (skill) => !coverage.includes(skill),
    )

    const minFree = Math.min(
      ...members.map((member) => member.min_free_hours),
    )

    const availableCount = members.filter(
      (member) => member.is_available && member.min_free_hours > 0,
    ).length

    const fullyAvailable = availableCount === headcount
    const fullyQualified = missing.length === 0

    const score = Math.round(
      members.reduce((sum, member) => sum + member.match_score, 0) /
        members.length,
    )
    const scoreBreakdown = scoreBreakdownForTeam(members)
    const avgExperience = scoreBreakdown.experience.earned
    const avgPerformance = members
      .map((member) => member.performance_rating)
      .filter((rating): rating is number => rating !== null)
    const performanceSummary = avgPerformance.length
      ? `${round1(avgPerformance.reduce((sum, r) => sum + r, 0) / avgPerformance.length)}/5`
      : 'unavailable'

    const reasons = [
      `Team covers ${coverage.length} of ${requiredSkills.length} required skills`,
      fullyAvailable
        ? `All ${headcount} members have free capacity in every delivery week`
        : `${headcount - availableCount} member(s) have at least one week with no free capacity`,
      fullyQualified
        ? 'All required skills are covered'
        : `Skill gaps: ${missing.join(', ')}`,
      `Average experience score ${avgExperience}/${round1(scoreBreakdown.experience.max)}; performance ${performanceSummary}`,
      scoreBreakdown.cost.max > 0
        ? `Average cost efficiency ${scoreBreakdown.cost.earned}/${round1(scoreBreakdown.cost.max)}`
        : 'Cost scoring skipped because no hourly rates are available',
      `Average team match score ${score}/100`,
    ]

    options.push({
      id: options.length + 1,
      member_ids: members.map((member) => member.id),
      members,
      score,
      score_breakdown: scoreBreakdown,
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

  return options.map((option, index) => ({ ...option, id: index + 1 }))
}

export function compareCandidates(
  a: ScoredCandidate,
  b: ScoredCandidate,
): number {
  return (
    b.match_score - a.match_score ||
    b.domain_fit_score - a.domain_fit_score ||
    b.delivery_reliability_score - a.delivery_reliability_score ||
    b.experience_score - a.experience_score ||
    b.performance_score - a.performance_score ||
    b.cost_score - a.cost_score ||
    b.min_free_hours - a.min_free_hours ||
    a.name.localeCompare(b.name) ||
    a.id - b.id
  )
}
