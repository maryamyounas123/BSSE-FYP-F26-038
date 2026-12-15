'use client'

import { Suspense, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  Check,
  Plus,
  ShieldAlert,
  Trash2,
} from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import {
  SCORING_PRESETS,
  parseWeights,
  DEFAULT_WEIGHTS,
  type ScoringWeights,
  type CandidateHighlight,
} from '@/lib/team-scoring'

// ─── Types ──────────────────────────────────────────────────────────────────

type Candidate = {
  id: number
  name: string
  role: string | null
  match_score: number
  score_breakdown?: ScoreBreakdown
  min_free_hours: number
  avg_free_hours: number
  weekly_capacity?: number
  covered_skills: string[]
  missing_skills: string[]
  is_available: boolean
  reason: string
  highlights?: CandidateHighlight[]
}

type ScorePart = { earned: number; max: number }
type ScoreBreakdown = {
  skills?: ScorePart
  availability?: ScorePart
  experience?: ScorePart
  performance?: ScorePart
  cost?: ScorePart
  bonus?: ScorePart
  domain_fit?: ScorePart
  delivery_reliability?: ScorePart
}

type Requirement = {
  id: number
  project_id: number
  project_name: string
  headcount: number
  delivery_start: string
  delivery_end: string
  budget_cap?: number | null
  min_level?: number
  must_include?: number[]
  avoid?: number[]
  hours_per_week?: number | null
}

type TeamOption = {
  id: number
  members: Candidate[]
  score: number
  score_breakdown?: ScoreBreakdown
  coverage: string[]
  missing_skills: string[]
  min_free_hours: number
  available_member_count: number
  is_fully_available: boolean
  is_fully_qualified: boolean
  reason: string
  explanation?: string[]
  cost?: number
  budget_cap?: number | null
  within_budget?: boolean
}

type Suggestion = {
  type: 'delay_start' | 'reduce_hours' | 'raise_budget' | 'contractor'
  message: string
  new_start?: string | null
  new_end?: string | null
  hours_per_week?: number | null
  budget_cap?: number | null
}

type MissingSkillReportRow = {
  skill: string
  required_level: number
  qualified_people: number
  available_people: number
  qualified_employee_names: string[]
  available_employee_names: string[]
}

type Infeasibility = {
  reason?: string
  reasons: string[]
  missing_skill_report: MissingSkillReportRow[]
  available_eligible_people: number
  headcount_shortfall: number
  suggestions: Suggestion[]
}

type Feasibility = {
  requested_headcount: number
  available_people: number
  headcount_shortfall: number
  missing_skills: {
    skill: string
    qualified_people: number
    available_people: number
    qualified_employee_names: string[]
    available_employee_names: string[]
  }[]
  feasible: boolean
}

type CapacityWarning = {
  employee_id: number
  employee_name: string
  week_start: string
  target_hours: number
  available_hours: number
  over_capacity_hours: number
}

type AssignmentWarning = {
  message?: string
  requires_confirmation?: boolean
  missing_skills?: { skill: string; required_level: string }[]
  capacity_warnings?: CapacityWarning[]
}

type OptimizerMode = 'optimized' | 'fallback' | 'unknown'

// ─── Helpers ────────────────────────────────────────────────────────────────

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const toNumber = (value: unknown, fallback = 0): number => {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function normalizeInfeasibility(value: unknown): Infeasibility | null {
  if (!isRecord(value)) return null

  const reason =
    typeof value.reason === 'string' && value.reason.trim()
      ? value.reason.trim()
      : undefined

  const reasons = Array.isArray(value.reasons)
    ? value.reasons.filter(
        (item): item is string => typeof item === 'string' && item.trim().length > 0,
      )
    : reason
      ? [reason]
      : []

  const missingSkillReport: MissingSkillReportRow[] = Array.isArray(
    value.missing_skill_report,
  )
    ? value.missing_skill_report
        .filter(isRecord)
        .map((row, index) => ({
          skill:
            typeof row.skill === 'string' && row.skill.trim()
              ? row.skill
              : `Skill ${index + 1}`,
          required_level: toNumber(row.required_level),
          qualified_people: toNumber(row.qualified_people),
          available_people: toNumber(row.available_people),
          qualified_employee_names: Array.isArray(row.qualified_employee_names)
            ? row.qualified_employee_names.filter(
                (name): name is string => typeof name === 'string',
              )
            : [],
          available_employee_names: Array.isArray(row.available_employee_names)
            ? row.available_employee_names.filter(
                (name): name is string => typeof name === 'string',
              )
            : [],
        }))
    : []

  const validSuggestionTypes = [
    'delay_start',
    'reduce_hours',
    'raise_budget',
    'contractor',
  ] as const

  const suggestions: Suggestion[] = Array.isArray(value.suggestions)
    ? value.suggestions
        .filter(isRecord)
        .filter(
          (item) =>
            typeof item.message === 'string' &&
            validSuggestionTypes.includes(
              item.type as (typeof validSuggestionTypes)[number],
            ),
        )
        .map((item) => ({
          type: item.type as Suggestion['type'],
          message: item.message as string,
          new_start:
            typeof item.new_start === 'string' || item.new_start === null
              ? item.new_start
              : undefined,
          new_end:
            typeof item.new_end === 'string' || item.new_end === null
              ? item.new_end
              : undefined,
          hours_per_week:
            item.hours_per_week == null
              ? (item.hours_per_week as null | undefined)
              : toNumber(item.hours_per_week),
          budget_cap:
            item.budget_cap == null
              ? (item.budget_cap as null | undefined)
              : toNumber(item.budget_cap),
        }))
    : []

  return {
    reason,
    reasons,
    missing_skill_report: missingSkillReport,
    available_eligible_people: toNumber(value.available_eligible_people),
    headcount_shortfall: toNumber(value.headcount_shortfall),
    suggestions,
  }
}

const pkr = (value: number) =>
  new Intl.NumberFormat('en-PK', {
    style: 'currency',
    currency: 'PKR',
    maximumFractionDigits: 0,
  }).format(value)

// ─── Score breakdown bar ─────────────────────────────────────────────────────

const SCORE_PARTS: { key: keyof ScoreBreakdown; label: string; color: string }[] = [
  { key: 'skills',               label: 'Skills',      color: '#2868e8' },
  { key: 'availability',         label: 'Avail',       color: '#1d7a46' },
  { key: 'experience',           label: 'Exp',         color: '#7c3aed' },
  { key: 'performance',          label: 'Perf',        color: '#d97706' },
  { key: 'domain_fit',           label: 'Domain',      color: '#0f766e' },
  { key: 'delivery_reliability', label: 'Reliability', color: '#be185d' },
  { key: 'cost',                 label: 'Cost',        color: '#0891b2' },
  { key: 'bonus',                label: 'Bonus',       color: '#71809a' },
]

function ScoreBreakdownBar({ breakdown }: { breakdown?: ScoreBreakdown }) {
  const parts = SCORE_PARTS.flatMap(({ key, label, color }) => {
    const part = breakdown?.[key]
    if (!part || !Number.isFinite(part.earned) || !Number.isFinite(part.max) || part.max <= 0)
      return []
    return [{ label, color, earned: part.earned, max: part.max }]
  })

  if (!parts.length) return null

  return (
    <div className="mt-1.5 space-y-0.5">
      {parts.map(({ label, color, earned, max }) => (
        <div key={label} className="flex items-center gap-1.5">
          <span className="w-10 shrink-0 text-right text-[7px] text-[#71809a]">{label}</span>
          <div className="flex-1 overflow-hidden rounded-full bg-[#eef1f5]" style={{ height: 4 }}>
            <div
              className="h-full rounded-full transition-all"
              style={{ width: `${Math.min(100, Math.round((earned / max) * 100))}%`, backgroundColor: color }}
            />
          </div>
          <span className="w-8 shrink-0 text-[7px] text-[#71809a]">
            {Number(earned.toFixed(1))}/{Number(max.toFixed(0))}
          </span>
        </div>
      ))}
    </div>
  )
}

// ─── Candidate highlights ────────────────────────────────────────────────────

const HIGHLIGHT_STYLES: Record<
  CandidateHighlight['sentiment'],
  string
> = {
  positive: 'bg-[#edf7f2] text-[#1d7a46]',
  negative: 'bg-[#fff5f6] text-[#a12d3a]',
  neutral: 'bg-[#f2f5fa] text-[#405675]',
}

function HighlightChips({ highlights }: { highlights?: CandidateHighlight[] }) {
  if (!highlights?.length) return null
  return (
    <div className="mt-2 flex flex-wrap gap-1">
      {highlights.map((h, i) => (
        <span
          key={`${h.kind}-${i}`}
          className={`rounded-full px-2 py-0.5 text-[7.5px] font-medium leading-tight ${HIGHLIGHT_STYLES[h.sentiment]}`}
        >
          {h.label}
        </span>
      ))}
    </div>
  )
}

// ─── Scoring weights badge ───────────────────────────────────────────────────

function ScoringWeightsBadge({ weights }: { weights: ScoringWeights }) {
  const preset = (Object.keys(SCORING_PRESETS) as Array<keyof typeof SCORING_PRESETS>).find(
    (key) => {
      const p = SCORING_PRESETS[key].weights
      return (
        Math.abs(p.skills - weights.skills) < 1 &&
        Math.abs(p.availability - weights.availability) < 1 &&
        Math.abs(p.cost - weights.cost) < 1
      )
    },
  )
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#dce3ed] bg-[#f7f9fc] px-2.5 py-1 text-[8.5px] font-semibold text-[#405675]">
      <span className="size-1.5 rounded-full bg-[#2868e8]" />
      {preset ? SCORING_PRESETS[preset].label : 'Custom'} scoring
    </span>
  )
}

// ─── Skill report table ──────────────────────────────────────────────────────

function SkillReportTable({ rows }: { rows: MissingSkillReportRow[] }) {
  if (rows.length === 0) return null
  return (
    <div className="mt-4">
      <p className="text-[9px] font-semibold text-[#102a55]">
        Skill and availability breakdown
      </p>
      <div className="mt-1 overflow-x-auto rounded-md border border-[#e8edf4] bg-white">
        <table className="w-full text-left text-[9px] text-[#3b4f70]">
          <thead className="bg-[#f7f9fc] text-[#71809a]">
            <tr>
              <th className="px-2 py-1.5 font-semibold">Skill</th>
              <th className="px-2 py-1.5 font-semibold">Min level</th>
              <th className="px-2 py-1.5 font-semibold">Qualified</th>
              <th className="px-2 py-1.5 font-semibold">Available full period</th>
              <th className="px-2 py-1.5 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.skill} className="border-t border-[#eef1f5]">
                <td className="px-2 py-1.5 font-medium text-[#102a55]">{row.skill}</td>
                <td className="px-2 py-1.5">{row.required_level}/5</td>
                <td className="px-2 py-1.5">
                  {row.qualified_people}
                  {row.qualified_employee_names.length > 0 && (
                    <span className="block text-[8px] text-[#71809a]">
                      {row.qualified_employee_names.slice(0, 3).join(', ')}
                    </span>
                  )}
                </td>
                <td className="px-2 py-1.5">
                  {row.available_people}
                  {row.available_employee_names.length > 0 && (
                    <span className="block text-[8px] text-[#71809a]">
                      {row.available_employee_names.slice(0, 3).join(', ')}
                    </span>
                  )}
                </td>
                <td
                  className={`px-2 py-1.5 font-semibold ${
                    row.qualified_people === 0 || row.available_people === 0
                      ? 'text-[#a12d3a]'
                      : 'text-[#1d7a46]'
                  }`}
                >
                  {row.qualified_people === 0
                    ? 'No qualified employees'
                    : row.available_people === 0
                      ? 'Not available for full period'
                      : 'Available'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// ─── Utility ────────────────────────────────────────────────────────────────

function weeksForRange(start: string, end: string): string[] {
  const parse = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00.000Z`)
  const monday = (value: string) => {
    const date = parse(value)
    const day = date.getUTCDay()
    date.setUTCDate(date.getUTCDate() - ((day + 6) % 7))
    return date
  }
  const result: string[] = []
  const last = monday(end)
  const current = monday(start)
  while (current.getTime() <= last.getTime()) {
    result.push(current.toISOString().slice(0, 10))
    current.setUTCDate(current.getUTCDate() + 7)
  }
  return result
}

// ─── Main component ──────────────────────────────────────────────────────────

function RecommendationResults() {
  const { can } = useWorkspacePermissions()
  const searchParams = useSearchParams()
  const router = useRouter()
  const requirementId = searchParams.get('requirementId')
  const weightsParam = searchParams.get('scoring_weights')

  const scoringWeights: ScoringWeights = useMemo(() => {
    if (!weightsParam) return DEFAULT_WEIGHTS
    try {
      return parseWeights(JSON.parse(decodeURIComponent(weightsParam)))
    } catch {
      return DEFAULT_WEIGHTS
    }
  }, [weightsParam])

  const [requirement, setRequirement] = useState<Requirement | null>(null)
  const [teams, setTeams] = useState<TeamOption[]>([])
  const [candidates, setCandidates] = useState<Candidate[]>([])
  const [requiredSkills, setRequiredSkills] = useState<string[]>([])
  const [feasibility, setFeasibility] = useState<Feasibility | null>(null)
  const [infeasibility, setInfeasibility] = useState<Infeasibility | null>(null)
  const [requirementSkills, setRequirementSkills] = useState<
    { name: string; required_level: string }[]
  >([])
  const [optimizerMode, setOptimizerMode] = useState<OptimizerMode>('unknown')
  const [retrying, setRetrying] = useState(false)
  const [selectedId, setSelectedId] = useState(1)
  const [selectedEmployeeIds, setSelectedEmployeeIds] = useState<number[]>([])
  const [hours, setHours] = useState<Record<string, string>>({})
  const [addEmployeeId, setAddEmployeeId] = useState('')
  const [warning, setWarning] = useState<AssignmentWarning | null>(null)
  const [confirmOverride, setConfirmOverride] = useState(false)
  const [loadedRequirementId, setLoadedRequirementId] = useState<string | null>(null)
  const loading = Boolean(requirementId) && loadedRequirementId !== requirementId
  const [assigning, setAssigning] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    if (!requirementId) return

    const url = `/api/team-recommendations?requirement_id=${encodeURIComponent(requirementId)}${
      weightsParam ? `&scoring_weights=${weightsParam}` : ''
    }`

    fetch(url)
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) {
          throw new Error(body.message || 'Could not load team recommendations.')
        }
        return body
      })
      .then((body) => {
        if (!active) return

        const loadedTeams = (Array.isArray(body.teams) ? body.teams : []) as TeamOption[]
        const loadedCandidates = (Array.isArray(body.candidates)
          ? body.candidates
          : []) as Candidate[]
        const loadedSkills = (Array.isArray(body.skills) ? body.skills : []) as {
          name: string
          required_level: string
        }[]

        const solverUsed =
          typeof body.solver?.used === 'string' ? body.solver.used.toLowerCase() : null
        const isFallback = solverUsed === 'fallback'
        const hasConfirmedOptimizerResult = Boolean(solverUsed) && !isFallback

        setOptimizerMode(
          isFallback ? 'fallback' : hasConfirmedOptimizerResult ? 'optimized' : 'unknown',
        )
        setRequirement(body.requirement as Requirement)
        setTeams(loadedTeams)
        setCandidates(loadedCandidates)
        setRequiredSkills(
          loadedSkills
            .filter((skill) => typeof skill?.name === 'string')
            .map((skill) => skill.name),
        )
        setFeasibility(isRecord(body.feasibility) ? (body.feasibility as Feasibility) : null)
        setInfeasibility(normalizeInfeasibility(body.infeasibility))
        setRequirementSkills(
          loadedSkills
            .filter((skill) => typeof skill?.name === 'string')
            .map((skill) => ({
              name: skill.name,
              required_level: skill.required_level || 'Junior',
            })),
        )

        const firstTeam = loadedTeams[0]
        setSelectedId(firstTeam?.id ?? 1)
        setSelectedEmployeeIds(
          Array.isArray(firstTeam?.members) ? firstTeam.members.map((m) => m.id) : [],
        )
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error ? loadError.message : 'Could not load recommendations.',
          )
        }
      })
      .finally(() => {
        if (active) setLoadedRequirementId(requirementId)
      })

    return () => {
      active = false
    }
  }, [requirementId, weightsParam])

  const deliveryWeeks = useMemo(() => {
    if (!requirement) return []
    return weeksForRange(requirement.delivery_start, requirement.delivery_end)
  }, [requirement])

  const allCandidates = useMemo(() => {
    const combined = [
      ...candidates,
      ...teams.flatMap((team) => (Array.isArray(team.members) ? team.members : [])),
    ]
    return Array.from(
      new Map(combined.map((candidate) => [candidate.id, candidate])).values(),
    )
  }, [candidates, teams])

  const candidateById = useMemo(
    () => new Map(allCandidates.map((candidate) => [candidate.id, candidate])),
    [allCandidates],
  )

  const selectedMembers = selectedEmployeeIds
    .map((id) => candidateById.get(id))
    .filter((member): member is Candidate => Boolean(member))

  const availableCandidates = allCandidates.filter(
    (candidate) => !selectedEmployeeIds.includes(candidate.id),
  )

  const selectedTeam = teams.find((team) => team.id === selectedId)

  const confirmedInfeasibility = optimizerMode === 'optimized' ? infeasibility : null

  const hasFullyEligibleTeam =
    optimizerMode === 'optimized' &&
    !confirmedInfeasibility &&
    teams.some(
      (team) => team.is_fully_available && team.is_fully_qualified && team.within_budget !== false,
    )

  const retryWith = async (overrides: {
    start?: string | null
    end?: string | null
    budget?: number | null
    hours?: number | null
  }) => {
    if (!requirement) return
    setRetrying(true)
    setError(null)
    try {
      const todayIso = new Date().toISOString().slice(0, 10)
      let nextStart = overrides.start ?? requirement.delivery_start
      let nextEnd = overrides.end ?? requirement.delivery_end

      if (nextStart < todayIso) {
        const spanDays = Math.max(
          7,
          Math.round(
            (Date.parse(`${nextEnd}T00:00:00Z`) -
              Date.parse(`${nextStart}T00:00:00Z`)) /
              86400000,
          ),
        )
        nextStart = todayIso
        const shiftedEnd = new Date(`${todayIso}T00:00:00.000Z`)
        shiftedEnd.setUTCDate(shiftedEnd.getUTCDate() + spanDays)
        nextEnd = shiftedEnd.toISOString().slice(0, 10)
      }

      const response = await fetch('/api/team-recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: requirement.project_id,
          headcount: requirement.headcount,
          budget_cap: overrides.budget ?? requirement.budget_cap ?? null,
          delivery_start: nextStart,
          delivery_end: nextEnd,
          min_level: requirement.min_level ?? 1,
          must_include: requirement.must_include ?? [],
          avoid: requirement.avoid ?? [],
          hours_per_week: overrides.hours ?? requirement.hours_per_week ?? null,
          scoring_weights: scoringWeights,
          skills: requirementSkills,
        }),
      })
      const body = await response.json()
      if (!response.ok || !body.success)
        throw new Error(body.message || 'Could not re-run the search.')

      const newWeightsParam = encodeURIComponent(JSON.stringify(scoringWeights))
      router.push(
        `/team-recommendation/results?requirementId=${encodeURIComponent(body.requirement_id)}&scoring_weights=${newWeightsParam}`,
      )
    } catch (retryError) {
      setError(
        retryError instanceof Error ? retryError.message : 'Could not re-run the search.',
      )
    } finally {
      setRetrying(false)
    }
  }

  const totalHoursByEmployee = selectedMembers.map((member) => ({
    member,
    total: deliveryWeeks.reduce(
      (sum, week) => sum + Math.max(0, Number(hours[`${member.id}:${week}`] ?? 0)),
      0,
    ),
  }))

  const hasValidHours =
    totalHoursByEmployee.length === selectedEmployeeIds.length &&
    totalHoursByEmployee.length > 0 &&
    totalHoursByEmployee.every(({ total }) => Number.isFinite(total) && total > 0) &&
    selectedMembers.every((member) =>
      deliveryWeeks.every((week) => {
        const value = hours[`${member.id}:${week}`] ?? '0'
        return (
          value.trim() !== '' &&
          Number.isFinite(Number(value)) &&
          Number(value) >= 0 &&
          Number(value) <= 168
        )
      }),
    )

  const updateHours = (employeeId: number, week: string, value: string) => {
    if (
      value !== '' &&
      (!Number.isFinite(Number(value)) || Number(value) < 0 || Number(value) > 168)
    )
      return
    setHours((previous) => ({ ...previous, [`${employeeId}:${week}`]: value }))
    setWarning(null)
    setConfirmOverride(false)
  }

  const selectTeam = (team: TeamOption) => {
    setSelectedId(team.id)
    setSelectedEmployeeIds(
      Array.isArray(team.members) ? team.members.map((member) => member.id) : [],
    )
    setWarning(null)
    setConfirmOverride(false)
    setError(null)
  }

  const addEmployee = () => {
    const id = Number(addEmployeeId)
    if (!id || selectedEmployeeIds.includes(id)) return
    if (selectedEmployeeIds.length >= (requirement?.headcount ?? 0)) return
    setSelectedEmployeeIds((previous) => [...previous, id])
    setAddEmployeeId('')
    setWarning(null)
    setConfirmOverride(false)
    setError(null)
  }

  const removeEmployee = (id: number) => {
    setSelectedEmployeeIds((previous) => previous.filter((item) => item !== id))
    setWarning(null)
    setConfirmOverride(false)
    setError(null)
  }

  const assign = async (override = false) => {
    if (!requirement || !requirementId) return
    if (selectedEmployeeIds.length !== requirement.headcount) {
      setError(`Select exactly ${requirement.headcount} team members.`)
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    if (!hasValidHours) {
      setError('Enter valid weekly hours greater than zero for every selected employee.')
      window.scrollTo({ top: 0, behavior: 'smooth' })
      return
    }
    setAssigning(true)
    setError(null)
    const employee_allocations = selectedMembers.flatMap((member) =>
      deliveryWeeks.map((week) => ({
        employee_id: member.id,
        week_start: week,
        hours: Number(hours[`${member.id}:${week}`] ?? 0),
      })),
    )
    try {
      const response = await fetch('/api/team-recommendations/assign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requirement_id: requirementId,
          employee_allocations,
          confirm_override: override,
        }),
      })
      const body = await response.json()
      if (response.status === 409 && body.requires_confirmation) {
        setWarning(body as AssignmentWarning)
        setConfirmOverride(false)
        setTimeout(() => {
          document
            .getElementById('manager-review-box')
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
        }, 50)
        return
      }
      if (!response.ok || !body.success)
        throw new Error(body.message || 'Could not assign selected team.')
      router.push(`/projects/team-allocation?project_id=${requirement.project_id}`)
    } catch (assignError) {
      setError(
        assignError instanceof Error ? assignError.message : 'Could not assign team.',
      )
      window.scrollTo({ top: 0, behavior: 'smooth' })
    } finally {
      setAssigning(false)
    }
  }

  const selectedCoverage = selectedTeam
    ? requiredSkills.filter((skill) => (selectedTeam.coverage ?? []).includes(skill))
    : []

  const canAssign = Boolean(
    can('team_recommendations.assign') &&
      requirement &&
      selectedEmployeeIds.length === requirement.headcount &&
      hasValidHours,
  )

  const fallbackSkillReport =
    optimizerMode !== 'optimized' ? infeasibility?.missing_skill_report ?? [] : []

  return (
    <div className="mx-auto max-w-[1120px] px-5 py-6 md:px-7">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55]">
            Recommended teams
          </h1>
          <p className="mt-1.5 text-[11px] text-[#71809a]">
            {requirement
              ? `${requirement.project_name} · ${requirement.headcount} people · ${requirement.delivery_start} to ${requirement.delivery_end}`
              : 'Ranked using employee skills and availability.'}
          </p>
        </div>
        <ScoringWeightsBadge weights={scoringWeights} />
      </div>

      {(error || !requirementId) && (
        <p
          role="alert"
          className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]"
        >
          {error ??
            'Team requirement is missing. Define requirements before viewing recommendations.'}
        </p>
      )}

      {loading && requirementId && (
        <p className="py-12 text-center text-[10px] text-[#71809a]">
          Calculating skill coverage and availability…
        </p>
      )}

      {!loading && optimizerMode === 'fallback' && teams.length > 0 && (
        <div
          role="status"
          className="mt-3 flex items-start gap-2.5 rounded-xl border border-[#f1dfbd] bg-[#fffaf0] p-3.5 text-[9.5px] text-[#805515]"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#b7791f]" />
          <div>
            <p className="font-semibold text-[#805515]">
              CP-SAT Solver Offline — Showing Standard Heuristic Fallback
            </p>
            <p className="mt-0.5 leading-relaxed">
              The Python OR-Tools optimization service could not be reached. Budget caps, minimum
              skill levels, and must-include/avoid rules are not strictly guaranteed in fallback
              results.
            </p>
          </div>
        </div>
      )}

      {!loading && confirmedInfeasibility && requirement && (
        <section className="mt-5 rounded-xl border border-[#f1d3d7] bg-[#fff5f6] p-4">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#a12d3a]" />
            <div className="min-w-0 flex-1">
              <h2 className="text-[13px] font-semibold text-[#a12d3a]">No feasible team</h2>
              <p className="mt-1 text-[9px] text-[#a12d3a]">
                The optimizer confirmed that no team of {requirement.headcount} meets every
                requirement at the same time.
              </p>
              {confirmedInfeasibility.reasons.length > 0 ? (
                <ul className="mt-3 list-disc space-y-1 pl-4 text-[9px] text-[#7a2430]">
                  {confirmedInfeasibility.reasons.map((reason, index) => (
                    <li key={`${index}:${reason}`}>{reason}</li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-[9px] text-[#7a2430]">
                  {confirmedInfeasibility.reason ||
                    'The optimizer could not find a team that meets all requirements.'}
                </p>
              )}
              <SkillReportTable rows={confirmedInfeasibility.missing_skill_report} />
              {confirmedInfeasibility.suggestions.length > 0 && (
                <>
                  <p className="mt-4 text-[9px] font-semibold text-[#102a55]">What you can try</p>
                  <ul className="mt-1 space-y-2">
                    {confirmedInfeasibility.suggestions.map((item, index) => (
                      <li
                        key={`${item.type}:${item.message}:${index}`}
                        className="flex flex-col gap-2 rounded-md border border-[#e8edf4] bg-white px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <span className="text-[9px] text-[#3b4f70]">{item.message}</span>
                        {can('team_recommendations.assign') &&
                          item.type === 'delay_start' &&
                          item.new_start && (
                            <button
                              type="button"
                              disabled={retrying}
                              onClick={() =>
                                void retryWith({ start: item.new_start, end: item.new_end })
                              }
                              className="h-8 shrink-0 rounded-md bg-[#2868e8] px-3 text-[10px] font-semibold text-white disabled:opacity-50"
                            >
                              {retrying ? 'Searching…' : 'Try this date'}
                            </button>
                          )}
                        {can('team_recommendations.assign') &&
                          item.type === 'raise_budget' &&
                          item.budget_cap != null && (
                            <button
                              type="button"
                              disabled={retrying}
                              onClick={() =>
                                void retryWith({ budget: Math.ceil(item.budget_cap ?? 0) })
                              }
                              className="h-8 shrink-0 rounded-md bg-[#eef3ff] px-3 text-[10px] font-semibold text-[#2868e8] disabled:opacity-50"
                            >
                              Try {pkr(item.budget_cap)}
                            </button>
                          )}
                        {can('team_recommendations.assign') &&
                          item.type === 'reduce_hours' &&
                          item.hours_per_week != null && (
                            <button
                              type="button"
                              disabled={retrying}
                              onClick={() => void retryWith({ hours: item.hours_per_week })}
                              className="h-8 shrink-0 rounded-md bg-[#eef3ff] px-3 text-[10px] font-semibold text-[#2868e8] disabled:opacity-50"
                            >
                              Try {item.hours_per_week} h/week
                            </button>
                          )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {teams.length > 0 && (
                <p className="mt-4 text-[9px] text-[#71809a]">
                  The closest alternative is shown below. It is not a feasible team, and assigning
                  it requires manager review and override.
                </p>
              )}
            </div>
          </div>
        </section>
      )}

      {!loading && optimizerMode !== 'optimized' && fallbackSkillReport.length > 0 && (
        <section className="mt-5 rounded-xl border border-[#e8edf4] bg-white p-4">
          <h2 className="text-[11px] font-semibold text-[#102a55]">
            Skill qualification and availability
          </h2>
          <p className="mt-1 text-[9px] text-[#71809a]">
            These counts describe employee data. They do not represent an infeasibility verdict
            from the optimizer.
          </p>
          <SkillReportTable rows={fallbackSkillReport} />
        </section>
      )}

      {!loading && teams.length > 0 && (
        <>
          {optimizerMode === 'optimized' &&
            !hasFullyEligibleTeam &&
            !confirmedInfeasibility && (
              <div className="mt-5 flex gap-3 rounded-xl border border-[#f1dfbd] bg-[#fffaf0] p-4">
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-[#b7791f]" />
                <div>
                  <p className="text-[11px] font-semibold text-[#805515]">
                    No fully eligible team found
                  </p>
                  <p className="mt-1 text-[9px] leading-relaxed text-[#805515]">
                    Review the skill coverage, budget and weekly capacity before assigning.
                  </p>
                </div>
              </div>
            )}

          {/* ── Team option cards ──────────────────────────────────────── */}
          <div className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
            {teams.map((team) => (
              <button
                key={team.id}
                type="button"
                onClick={() => selectTeam(team)}
                className={`flex flex-col rounded-xl bg-white p-4 text-left shadow-[0_3px_12px_rgba(33,59,95,.04)] ${
                  team.id === selectedId
                    ? 'border-2 border-[#2868e8]'
                    : 'border border-[#e8edf4] hover:border-[#c9d8f5]'
                }`}
              >
                <span className="flex items-start justify-between gap-2">
                  <span>
                    <span className="block text-[11px] font-semibold text-[#102a55]">
                      Option {team.id} · {team.score}% fit
                    </span>
                    <span className="mt-1 block text-[8px] text-[#71809a]">
                      {team.available_member_count}/{team.members.length} members available every
                      week
                    </span>
                    {team.cost != null && (
                      <span className="mt-2 block">
                        <span
                          className={`block text-[9px] font-semibold ${
                            team.within_budget === false ? 'text-[#a12d3a]' : 'text-[#102a55]'
                          }`}
                        >
                          {pkr(team.cost)}
                          {team.budget_cap
                            ? ` of ${pkr(team.budget_cap)}`
                            : ' · no budget cap'}
                        </span>
                        {team.budget_cap ? (
                          <span className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-[#e8edf4]">
                            <span
                              className={`block h-full rounded-full ${
                                team.within_budget === false ? 'bg-[#d6454f]' : 'bg-[#2868e8]'
                              }`}
                              style={{
                                width: `${Math.min(100, Math.round((team.cost / team.budget_cap) * 100))}%`,
                              }}
                            />
                          </span>
                        ) : null}
                      </span>
                    )}
                  </span>
                  {team.id === selectedId && (
                    <Check className="size-4 shrink-0 text-[#2868e8]" />
                  )}
                </span>

                {/* Per-component score bars for the team */}
                <ScoreBreakdownBar breakdown={team.score_breakdown} />

                <span className="mt-3 inline-flex self-start rounded-full bg-[#f2f5fa] px-2 py-1 text-[8px] font-semibold text-[#405675]">
                  {optimizerMode !== 'optimized'
                    ? 'Alternative suggestion · not optimized'
                    : confirmedInfeasibility
                      ? 'Closest alternative · infeasible'
                      : team.is_fully_available &&
                          team.is_fully_qualified &&
                          team.within_budget !== false
                        ? 'Fully eligible'
                        : 'Alternative suggestion'}
                </span>

                {/* Member rows with highlight chips */}
                <ul className="mt-4 space-y-2">
                  {(Array.isArray(team.members) ? team.members : []).map((candidate) => (
                    <li key={candidate.id} className="rounded-md bg-[#f7f9fc] px-2.5 py-2">
                      <span className="flex items-start justify-between gap-2">
                        <span>
                          <span className="block text-[9px] font-semibold text-[#102a55]">
                            {candidate.name}
                          </span>
                          <span className="text-[8px] text-[#71809a]">
                            {candidate.role || 'Role not set'}
                          </span>
                        </span>
                        <span className="shrink-0 text-right text-[8px] text-[#3b4f70]">
                          {candidate.min_free_hours}h min free
                          <br />
                          {Number(candidate.avg_free_hours.toFixed(1))}h avg free
                          <br />
                          <span className="font-semibold text-[#2868e8]">
                            {candidate.match_score}% match
                          </span>
                        </span>
                      </span>

                      {/* Attribute highlight chips */}
                      <HighlightChips highlights={candidate.highlights} />

                      {/* Score bars per candidate */}
                      <ScoreBreakdownBar breakdown={candidate.score_breakdown} />

                      {(candidate.missing_skills ?? []).length > 0 && (
                        <span className="mt-2 block text-[8px] font-medium text-[#a12d3a]">
                          Skill gaps: {(candidate.missing_skills ?? []).join(', ')}
                        </span>
                      )}
                      {!candidate.is_available && (
                        <span className="mt-1 block text-[8px] font-medium text-[#a12d3a]">
                          Capacity gap: at least one delivery week has no free hours.
                        </span>
                      )}
                    </li>
                  ))}
                </ul>

                <span className="mt-3 block text-[8px] font-medium text-[#102a55]">
                  Skills covered:{' '}
                  <span className="font-normal text-[#3b4f70]">
                    {(team.coverage ?? []).join(', ') || 'None'}
                  </span>
                </span>

                {(team.missing_skills ?? []).length > 0 && (
                  <span className="mt-2 block text-[8px] text-[#a12d3a]">
                    Team skill gaps: {(team.missing_skills ?? []).join(', ')}
                  </span>
                )}

                {team.explanation?.length ? (
                  <span className="mt-2 block">
                    <span className="block text-[8px] font-semibold text-[#102a55]">
                      Why this team
                    </span>
                    <span className="mt-1 block space-y-1">
                      {team.explanation.map((line, index) => (
                        <span
                          key={`${index}:${line}`}
                          className="block text-[8px] leading-snug text-[#3b4f70]"
                        >
                          - {line}
                        </span>
                      ))}
                    </span>
                  </span>
                ) : (
                  <span className="mt-2 block text-[8px] leading-relaxed text-[#3b4f70]">
                    {team.reason}
                  </span>
                )}
              </button>
            ))}
          </div>

          {/* ── Customise selected team ────────────────────────────────── */}
          <section className="mt-6 rounded-xl border border-[#e8edf4] bg-white p-4">
            <h2 className="text-[13px] font-semibold text-[#102a55]">Customize selected team</h2>
            <p className="mt-1 text-[9px] text-[#71809a]">
              Add, remove or replace employees. Required team size: {requirement?.headcount}.
            </p>

            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <select
                value={addEmployeeId}
                onChange={(event) => setAddEmployeeId(event.target.value)}
                className="h-9 min-w-0 flex-1 rounded-md border border-[#dce4ef] bg-white px-3 text-[10px] text-[#102a55]"
              >
                <option value="">Choose an employee to add</option>
                {availableCandidates.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.name} · {candidate.role || 'Role not set'}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={addEmployee}
                disabled={
                  !addEmployeeId ||
                  selectedEmployeeIds.length >= (requirement?.headcount ?? 0)
                }
                className="inline-flex h-9 items-center justify-center gap-1 rounded-md bg-[#eef3ff] px-3 text-[10px] font-semibold text-[#2868e8] disabled:opacity-40"
              >
                <Plus className="size-3" />
                Add member
              </button>
            </div>

            <div className="mt-4 space-y-3">
              {selectedMembers.map((member) => (
                <div key={member.id} className="rounded-lg border border-[#e8edf4] p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[10px] font-semibold text-[#102a55]">{member.name}</p>
                      <p className="text-[8px] text-[#71809a]">
                        {member.role || 'Role not set'} · {member.min_free_hours}h minimum free ·{' '}
                        {Number(member.avg_free_hours.toFixed(1))}h average free
                      </p>
                      <HighlightChips highlights={member.highlights} />
                    </div>
                    <button
                      type="button"
                      onClick={() => removeEmployee(member.id)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[9px] font-medium text-[#a12d3a] hover:bg-[#fff5f6]"
                    >
                      <Trash2 className="size-3" />
                      Remove
                    </button>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {deliveryWeeks.map((week) => (
                      <label key={week} className="block">
                        <span className="mb-1 block text-[8px] text-[#71809a]">{week}</span>
                        <div className="flex items-center gap-1">
                          <input
                            type="number"
                            min="0"
                            max="168"
                            step="0.5"
                            value={hours[`${member.id}:${week}`] ?? '0'}
                            onChange={(event) =>
                              updateHours(member.id, week, event.target.value)
                            }
                            className="h-8 w-full rounded-md border border-[#dce4ef] px-2 text-[10px] text-[#102a55]"
                          />
                          <span className="text-[9px] text-[#71809a]">h</span>
                        </div>
                      </label>
                    ))}
                  </div>

                  <p className="mt-2 text-right text-[9px] font-semibold text-[#405675]">
                    Total planned:{' '}
                    {totalHoursByEmployee.find((item) => item.member.id === member.id)?.total ?? 0}h
                  </p>
                </div>
              ))}

              {selectedMembers.length === 0 && (
                <p className="rounded-md bg-[#f7f9fc] p-3 text-[9px] text-[#71809a]">
                  No employees selected. Choose a recommended team or add employees.
                </p>
              )}
            </div>

            <p className="mt-3 text-[9px] text-[#71809a]">
              Selected: {selectedEmployeeIds.length}/{requirement?.headcount ?? 0} members.
              {selectedCoverage.length > 0
                ? ` Recommended team skills covered: ${selectedCoverage.join(', ')}.`
                : ''}
            </p>
          </section>

          {warning && (
            <section
              id="manager-review-box"
              className="mt-4 rounded-xl border border-[#f1dfbd] bg-[#fffaf0] p-4"
            >
              <div className="flex items-start gap-2">
                <ShieldAlert className="mt-0.5 size-4 shrink-0 text-[#b7791f]" />
                <div className="min-w-0">
                  <h3 className="text-[11px] font-semibold text-[#805515]">
                    Manager review required
                  </h3>
                  <p className="mt-1 text-[9px] text-[#805515]">
                    {warning.message ||
                      'The selected team has warnings. Review them before confirming an override.'}
                  </p>
                  {warning.missing_skills?.length ? (
                    <div className="mt-3">
                      <p className="text-[9px] font-semibold text-[#805515]">Skill gaps</p>
                      {warning.missing_skills.map((item) => (
                        <p key={item.skill} className="mt-1 text-[9px] text-[#805515]">
                          {item.skill} — required level: {item.required_level}
                        </p>
                      ))}
                    </div>
                  ) : null}
                  {warning.capacity_warnings?.length ? (
                    <div className="mt-3">
                      <p className="text-[9px] font-semibold text-[#805515]">
                        Weekly capacity warnings
                      </p>
                      {warning.capacity_warnings.map((item) => (
                        <p
                          key={`${item.employee_id}:${item.week_start}`}
                          className="mt-1 text-[9px] text-[#805515]"
                        >
                          {item.employee_name}, {item.week_start}: planned {item.target_hours}h,
                          available {item.available_hours}h, over by {item.over_capacity_hours}h.
                        </p>
                      ))}
                    </div>
                  ) : null}
                  <label className="mt-4 flex items-start gap-2 text-[9px] text-[#805515]">
                    <input
                      type="checkbox"
                      checked={confirmOverride}
                      onChange={(event) => setConfirmOverride(event.target.checked)}
                      className="mt-0.5"
                    />
                    I have reviewed these warnings and confirm this assignment override.
                  </label>
                  <button
                    type="button"
                    disabled={!confirmOverride || assigning}
                    onClick={() => void assign(true)}
                    className="mt-3 h-9 rounded-md bg-[#a66b13] px-4 text-[10px] font-semibold text-white disabled:opacity-40"
                  >
                    {assigning ? 'Assigning…' : 'Confirm override and assign'}
                  </button>
                </div>
              </div>
            </section>
          )}

          <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[9px] text-[#71809a]">
              Assigning creates weekly project allocations and employee notifications.
            </p>
            {can('team_recommendations.assign') && (
              <button
                type="button"
                disabled={!canAssign || assigning}
                onClick={() => void assign(false)}
                className="inline-flex h-9 items-center rounded-md bg-[#2868e8] px-4 text-[10px] font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40"
              >
                {assigning ? 'Assigning…' : 'Assign customized team'}
              </button>
            )}
          </div>
        </>
      )}

      {!loading && requirement && teams.length === 0 && !confirmedInfeasibility && (
        <div className="mt-6 rounded-xl border border-[#e8edf4] bg-white p-6 text-center">
          <AlertTriangle className="mx-auto size-5 text-[#e49a1b]" />
          <p className="mt-2 text-[11px] font-semibold text-[#102a55]">
            Not enough employees to form a suggested team
          </p>
          <p className="mt-1 text-[9px] text-[#71809a]">
            The workspace does not have enough employee profiles to meet the requested headcount.
          </p>
        </div>
      )}

      {!loading && feasibility && optimizerMode !== 'optimized' && teams.length > 0 && (
        <p className="mt-4 text-[9px] text-[#71809a]">
          Employee availability check: {feasibility.available_people} employees have free
          capacity in every delivery week; {feasibility.requested_headcount} are required. This
          is a data availability check, not an optimizer feasibility verdict.
        </p>
      )}

      {!loading &&
        feasibility &&
        optimizerMode === 'optimized' &&
        !hasFullyEligibleTeam &&
        !confirmedInfeasibility &&
        teams.length > 0 && (
          <p className="mt-4 text-[9px] text-[#71809a]">
            Strict availability check: {feasibility.available_people} employees have free
            capacity in every delivery week; {feasibility.requested_headcount} are required.
          </p>
        )}

      <Link
        href="/team-recommendation"
        className="mt-5 inline-block text-[9px] font-medium text-[#2868e8] hover:underline"
      >
        ← Change requirements
      </Link>
    </div>
  )
}

export default function RecommendedTeamsPage() {
  return (
    <AppShell active="Team Recommendation">
      <Suspense fallback={null}>
        <RecommendationResults />
      </Suspense>
    </AppShell>
  )
}
