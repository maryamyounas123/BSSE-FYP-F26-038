'use client'

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'
import {
  SCORING_PRESETS,
  type ScoringPreset,
  type ScoringWeights,
} from '@/lib/team-scoring'

type Project = { id: number; name: string }
type Skill = { id: number; name: string }
type Employee = { id: number; name: string; role: string | null }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function optionId(row: Record<string, unknown>, type: string): number {
  const rawId = row.id ?? row._id
  const id = typeof rawId === 'string' && rawId.trim() ? Number(rawId) : rawId
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0) {
    throw new Error(`The ${type} list contains an invalid id.`)
  }
  return id
}

function optionName(row: Record<string, unknown>, type: string): string {
  const name = [row.name, row.title].find(
    (value): value is string => typeof value === 'string' && value.trim().length > 0,
  )
  if (!name) throw new Error(`The ${type} list contains an item without a name.`)
  return name.trim()
}

function normalizeOptions<T>(
  value: unknown,
  type: string,
  createOption: (row: Record<string, unknown>, id: number, name: string) => T,
): T[] {
  if (!Array.isArray(value)) throw new Error(`The ${type} list is missing from the response.`)
  return value.map((item) => {
    if (!isRecord(item)) throw new Error(`The ${type} list contains an invalid item.`)
    return createOption(item, optionId(item, type), optionName(item, type))
  })
}

const SKILL_LEVEL_OPTIONS = [
  { num: 1, label: '1 · Beginner', apiLabel: 'Junior' as const },
  { num: 2, label: '2 · Junior', apiLabel: 'Junior' as const },
  { num: 3, label: '3 · Mid', apiLabel: 'Mid' as const },
  { num: 4, label: '4 · Senior', apiLabel: 'Senior' as const },
  { num: 5, label: '5 · Advanced / Expert', apiLabel: 'Advanced' as const },
]

type RequiredSkill = {
  name: string
  required_level: 'Junior' | 'Mid' | 'Senior' | 'Advanced'
  level_num: number
}

function getDefaultDeliveryDates() {
  const today = new Date()
  const start = new Date(today)
  const end = new Date(today)
  start.setUTCDate(start.getUTCDate() + 7)
  end.setUTCDate(end.getUTCDate() + 91)
  return `${start.toISOString().slice(0, 10)}|${end.toISOString().slice(0, 10)}`
}

function subscribeToDeliveryDates() {
  return () => {}
}

function getServerDeliveryDates() {
  return '|'
}

const WEIGHT_LABELS: { key: keyof ScoringWeights; label: string; description: string }[] = [
  { key: 'skills', label: 'Skill match', description: 'Skill presence and proficiency level vs required' },
  { key: 'availability', label: 'Availability', description: 'Free capacity across the delivery window' },
  { key: 'experience', label: 'Experience', description: 'Years, projects done and certifications per skill' },
  { key: 'performance', label: 'Past performance', description: 'Historical delivery / performance rating' },
  { key: 'cost', label: 'Cost efficiency', description: 'Hourly rate relative to others in the pool' },
  { key: 'bonus', label: 'Seniority bonus', description: 'Reward for exceeding the required skill level' },
  { key: 'domain_fit', label: 'Domain fit', description: "How closely the candidate's department/background aligns with the project's skill domain" },
  { key: 'delivery_reliability', label: 'Delivery reliability', description: 'Estimated on-time delivery consistency derived from performance rating, certifications and project history' },
]

export default function TeamRequirementsPage() {
  const { can } = useWorkspacePermissions()
  const router = useRouter()
  const defaultDeliveryDates = useSyncExternalStore(
    subscribeToDeliveryDates,
    getDefaultDeliveryDates,
    getServerDeliveryDates,
  ).split('|')
  const [deliveryDateOverrides, setDeliveryDateOverrides] = useState<{ start: string | null; end: string | null }>({
    start: null,
    end: null,
  })
  const [projects, setProjects] = useState<Project[]>([])
  const [catalog, setCatalog] = useState<Skill[]>([])
  const [projectId, setProjectId] = useState('')
  const deliveryStart = deliveryDateOverrides.start ?? defaultDeliveryDates[0]
  const deliveryEnd = deliveryDateOverrides.end ?? defaultDeliveryDates[1]
  const [headcount, setHeadcount] = useState('4')
  const [exactHeadcount, setExactHeadcount] = useState(true)
  const [budgetCap, setBudgetCap] = useState('')
  const [minLevel, setMinLevel] = useState('1')
  const [hoursPerWeek, setHoursPerWeek] = useState('')
  const [employees, setEmployees] = useState<Employee[]>([])
  const [mustInclude, setMustInclude] = useState<number[]>([])
  const [avoid, setAvoid] = useState<number[]>([])
  const [mustPick, setMustPick] = useState('')
  const [avoidPick, setAvoidPick] = useState('')
  const [skills, setSkills] = useState<RequiredSkill[]>([])
  const [skillName, setSkillName] = useState('')
  const [skillLevelNum, setSkillLevelNum] = useState<number>(3)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // --- scoring priority state ---
  const [activePreset, setActivePreset] = useState<ScoringPreset>('balanced')
  const [showSliders, setShowSliders] = useState(false)
  const [customWeights, setCustomWeights] = useState<ScoringWeights>(
    SCORING_PRESETS.balanced.weights,
  )

  const activeScoringWeights: ScoringWeights = showSliders
    ? customWeights
    : SCORING_PRESETS[activePreset].weights

  function applyPreset(preset: ScoringPreset) {
    setActivePreset(preset)
    setCustomWeights(SCORING_PRESETS[preset].weights)
  }

  function updateCustomWeight(key: keyof ScoringWeights, value: number) {
    setCustomWeights((prev) => ({ ...prev, [key]: value }))
    setShowSliders(true)
  }

  useEffect(() => {
    let active = true
    fetch('/api/team-recommendations')
      .then(async (response) => {
        const body: unknown = await response.json()
        if (!response.ok || !isRecord(body) || body.success !== true) {
          const message =
            isRecord(body) && typeof body.message === 'string'
              ? body.message
              : 'Could not load projects, skills, and employees.'
          throw new Error(message)
        }
        const projects = normalizeOptions(body.projects, 'project', (_row, id, name) => ({ id, name }))
        const skills = normalizeOptions(body.skills, 'skill', (_row, id, name) => ({ id, name }))
        const employees = normalizeOptions(body.employees, 'employee', (row, id, name) => ({
          id,
          name,
          role: typeof row.role === 'string' ? row.role : null,
        }))
        return { projects, skills, employees }
      })
      .then((body) => {
        if (!active) return
        setProjects(body.projects)
        setCatalog(body.skills)
        setEmployees(body.employees)
        setProjectId(String(body.projects[0]?.id ?? ''))
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Could not load recommendations.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [])

  const durationWeeks = useMemo(() => {
    if (!deliveryStart || !deliveryEnd || deliveryEnd < deliveryStart) return 0
    return Math.max(
      1,
      Math.ceil(
        (Date.parse(`${deliveryEnd}T00:00:00Z`) - Date.parse(`${deliveryStart}T00:00:00Z`)) /
          604800000,
      ),
    )
  }, [deliveryStart, deliveryEnd])

  const weeklyBudget = budgetCap ? Number(budgetCap) / Math.max(1, durationWeeks) : null

  const addSkill = () => {
    if (
      !skillName.trim() ||
      skills.some((skill) => skill.name.trim().toLowerCase() === skillName.trim().toLowerCase())
    )
      return
    const opt = SKILL_LEVEL_OPTIONS.find((item) => item.num === skillLevelNum) ?? SKILL_LEVEL_OPTIONS[2]
    setSkills((current) => [
      ...current,
      { name: skillName, required_level: opt.apiLabel, level_num: opt.num },
    ])
    setSkillName('')
  }

  const addMust = () => {
    const id = Number(mustPick)
    if (!id || mustInclude.includes(id)) return
    setMustInclude((current) => [...current, id])
    setAvoid((current) => current.filter((entry) => entry !== id))
    setMustPick('')
  }

  const addAvoid = () => {
    const id = Number(avoidPick)
    if (!id || avoid.includes(id)) return
    setAvoid((current) => [...current, id])
    setMustInclude((current) => current.filter((entry) => entry !== id))
    setAvoidPick('')
  }

  const employeeName = (id: number) =>
    employees.find((employee) => employee.id === id)?.name ?? `#${id}`

  const findTeams = async () => {
    setError(null)
    const parsedProjectId = Number(projectId)
    const parsedHeadcount = Number(headcount)
    const parsedMinLevel = Number(minLevel)

    if (
      !Number.isSafeInteger(parsedProjectId) ||
      parsedProjectId <= 0 ||
      !projects.some((project) => project.id === parsedProjectId)
    ) {
      setError('Select a valid project.')
      return
    }
    if (!Number.isInteger(parsedHeadcount) || parsedHeadcount < 1 || parsedHeadcount > 20) {
      setError('Headcount must be a whole number between 1 and 20.')
      return
    }
    if (!Number.isInteger(parsedMinLevel) || parsedMinLevel < 1 || parsedMinLevel > 5) {
      setError('Minimum skill level must be between 1 and 5.')
      return
    }
    if (!deliveryStart || !deliveryEnd || deliveryEnd < deliveryStart) {
      setError('Enter a valid delivery date range.')
      return
    }
    if (skills.length === 0 || skills.length > 20) {
      setError('Add between 1 and 20 required skills.')
      return
    }
    if (
      budgetCap &&
      (!Number.isFinite(Number(budgetCap)) || Number(budgetCap) < 0 || Number(budgetCap) > 1000000000000)
    ) {
      setError('Enter a valid non-negative budget cap.')
      return
    }
    if (mustInclude.length > parsedHeadcount) {
      setError('Must-include list is larger than the headcount.')
      return
    }
    if (
      hoursPerWeek &&
      (!Number.isFinite(Number(hoursPerWeek)) || Number(hoursPerWeek) <= 0 || Number(hoursPerWeek) > 80)
    ) {
      setError('Hours per week must be between 1 and 80.')
      return
    }

    setSaving(true)
    try {
      const response = await fetch('/api/team-recommendations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          project_id: parsedProjectId,
          headcount: parsedHeadcount,
          exact_headcount: exactHeadcount,
          budget_cap: budgetCap ? Number(budgetCap) : null,
          min_level: parsedMinLevel,
          must_include: mustInclude,
          avoid,
          hours_per_week: hoursPerWeek ? Number(hoursPerWeek) : null,
          delivery_start: deliveryStart,
          delivery_end: deliveryEnd,
          scoring_weights: activeScoringWeights,
          skills: skills.map((s) => ({
            name: s.name,
            required_level: s.required_level,
            level_num: s.level_num,
          })),
        }),
      })
      const body = await response.json()
      if (!response.ok || !body.success)
        throw new Error(body.message || 'Could not save team requirements.')

      const weightsParam = encodeURIComponent(JSON.stringify(activeScoringWeights))
      router.push(
        `/team-recommendation/results?requirementId=${encodeURIComponent(body.requirement_id)}&scoring_weights=${weightsParam}`,
      )
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not save team requirements.')
    } finally {
      setSaving(false)
    }
  }

  const selectedMinLevelLabel =
    SKILL_LEVEL_OPTIONS.find((item) => item.num === Number(minLevel))?.label ?? '1 · Beginner'

  // weight total for slider normalisation hint
  const weightTotal = Object.values(activeScoringWeights).reduce((s, v) => s + v, 0)

  return (
    <AppShell active="Team Recommendation">
      <div className="mx-auto max-w-[1120px] px-5 py-6 md:px-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55]">
              Team requirements
            </h1>
            <p className="mt-1.5 text-[11px] text-[#71809a]">
              Use real project, skill, and availability data to rank suitable team members.
            </p>
          </div>
          {can('team_recommendations.assign') && (
            <button
              type="button"
              disabled={saving || loading || !projectId}
              onClick={() => void findTeams()}
              className="inline-flex h-8 items-center self-start rounded-md bg-[#2868e8] px-3.5 text-[10px] font-semibold text-white shadow-sm disabled:opacity-50"
            >
              {saving ? 'Finding teams…' : 'Find best teams →'}
            </button>
          )}
        </div>

        {error && (
          <p
            role="alert"
            className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]"
          >
            {error}
          </p>
        )}

        {can('team_recommendations.assign') && (
          <div className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-[1fr_214px]">
            {/* ── Main form ────────────────────────────────────────────── */}
            <div className="flex flex-col gap-4">
              <section className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
                <div className="grid grid-cols-1 gap-x-3 gap-y-4 sm:grid-cols-2">
                  <label className="text-[9px] font-semibold text-[#102a55]">
                    Project
                    <select
                      value={projectId}
                      onChange={(event) => setProjectId(event.target.value)}
                      disabled={loading || projects.length === 0}
                      className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] bg-white px-2 text-[10px] text-[#102a55] disabled:opacity-60"
                    >
                      <option value="">
                        {loading
                          ? 'Loading projects…'
                          : projects.length
                            ? 'Select project'
                            : 'No projects found for this workspace'}
                      </option>
                      {projects.map((project) => (
                        <option key={project.id} value={project.id}>
                          {project.name}
                        </option>
                      ))}
                    </select>
                    {!loading && projects.length === 0 && (
                      <p role="status" className="mt-1 text-[9px] text-[#71809a]">
                        No projects found.{' '}
                        <Link href="/projects" className="text-[#2868e8] underline">
                          Add projects →
                        </Link>
                      </p>
                    )}
                  </label>

                  <div>
                    <label className="text-[9px] font-semibold text-[#102a55]">
                      Headcount
                      <div className="mt-1 flex gap-2">
                        <input
                          type="number"
                          min="1"
                          max="20"
                          value={headcount}
                          onChange={(event) => setHeadcount(event.target.value)}
                          className="h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]"
                        />
                        <select
                          aria-label="Headcount mode"
                          value={exactHeadcount ? 'exact' : 'upto'}
                          onChange={(event) =>
                            setExactHeadcount(event.target.value === 'exact')
                          }
                          className="h-8 rounded-md border border-[#dce3ed] bg-white px-2 text-[9px] text-[#102a55]"
                        >
                          <option value="exact">Exact</option>
                          <option value="upto">Up to</option>
                        </select>
                      </div>
                    </label>
                  </div>

                  <label className="text-[9px] font-semibold text-[#102a55]">
                    Delivery start
                    <input
                      type="date"
                      value={deliveryStart}
                      onChange={(event) =>
                        setDeliveryDateOverrides((current) => ({
                          ...current,
                          start: event.target.value,
                        }))
                      }
                      className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]"
                    />
                  </label>

                  <label className="text-[9px] font-semibold text-[#102a55]">
                    Delivery end
                    <input
                      type="date"
                      min={deliveryStart}
                      value={deliveryEnd}
                      onChange={(event) =>
                        setDeliveryDateOverrides((current) => ({
                          ...current,
                          end: event.target.value,
                        }))
                      }
                      className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]"
                    />
                  </label>

                  <label className="text-[9px] font-semibold text-[#102a55]">
                    Budget cap (PKR)
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={budgetCap}
                      onChange={(event) => setBudgetCap(event.target.value)}
                      className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]"
                    />
                  </label>

                  <label className="text-[9px] font-semibold text-[#102a55]">
                    Minimum skill level (1–5 scale)
                    <select
                      value={minLevel}
                      onChange={(event) => setMinLevel(event.target.value)}
                      className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]"
                    >
                      {SKILL_LEVEL_OPTIONS.map((opt) => (
                        <option key={opt.num} value={opt.num}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="text-[9px] font-semibold text-[#102a55]">
                    Hours per week per person (optional)
                    <input
                      type="number"
                      min="1"
                      max="80"
                      step="0.5"
                      value={hoursPerWeek}
                      onChange={(event) => setHoursPerWeek(event.target.value)}
                      className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]"
                    />
                  </label>

                  <div className="sm:col-span-2">
                    <p className="text-[9px] font-semibold text-[#102a55]">Must include</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-[#dce3ed] p-2">
                      <select
                        aria-label="Must-include employee"
                        value={mustPick}
                        onChange={(event) => setMustPick(event.target.value)}
                        disabled={loading || employees.length === 0}
                        className="h-7 min-w-32 rounded border border-[#e8edf4] px-2 text-[9px]"
                      >
                        <option value="">
                          {loading
                            ? 'Loading employees…'
                            : employees.length
                              ? 'Select employee'
                              : 'No employees found'}
                        </option>
                        {employees
                          .filter((employee) => !mustInclude.includes(employee.id))
                          .map((employee) => (
                            <option key={employee.id} value={employee.id}>
                              {employee.name}
                              {employee.role ? ` · ${employee.role}` : ''}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        onClick={addMust}
                        disabled={
                          !employees.some(
                            (employee) =>
                              String(employee.id) === mustPick &&
                              !mustInclude.includes(employee.id),
                          )
                        }
                        className="h-7 rounded border border-[#e8edf4] px-2 text-[9px] disabled:opacity-50"
                      >
                        Add
                      </button>
                      {mustInclude.map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() =>
                            setMustInclude((current) =>
                              current.filter((entry) => entry !== id),
                            )
                          }
                          className="rounded bg-[#edf4ff] px-2 py-1 text-[8px] font-medium text-[#2868e8]"
                        >
                          {employeeName(id)} ×
                        </button>
                      ))}
                    </div>
                    {!loading && employees.length === 0 && (
                      <p role="status" className="mt-1 text-[9px] text-[#71809a]">
                        No employees found.{' '}
                        <Link href="/people" className="text-[#2868e8] underline">
                          Add employees →
                        </Link>
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <p className="text-[9px] font-semibold text-[#102a55]">Avoid</p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-[#dce3ed] p-2">
                      <select
                        aria-label="Avoid employee"
                        value={avoidPick}
                        onChange={(event) => setAvoidPick(event.target.value)}
                        disabled={loading || employees.length === 0}
                        className="h-7 min-w-32 rounded border border-[#e8edf4] px-2 text-[9px]"
                      >
                        <option value="">
                          {loading
                            ? 'Loading employees…'
                            : employees.length
                              ? 'Select employee'
                              : 'No employees found'}
                        </option>
                        {employees
                          .filter((employee) => !avoid.includes(employee.id))
                          .map((employee) => (
                            <option key={employee.id} value={employee.id}>
                              {employee.name}
                              {employee.role ? ` · ${employee.role}` : ''}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        onClick={addAvoid}
                        disabled={
                          !employees.some(
                            (employee) =>
                              String(employee.id) === avoidPick &&
                              !avoid.includes(employee.id),
                          )
                        }
                        className="h-7 rounded border border-[#e8edf4] px-2 text-[9px] disabled:opacity-50"
                      >
                        Add
                      </button>
                      {avoid.map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() =>
                            setAvoid((current) =>
                              current.filter((entry) => entry !== id),
                            )
                          }
                          className="rounded bg-[#fff5f6] px-2 py-1 text-[8px] font-medium text-[#a12d3a]"
                        >
                          {employeeName(id)} ×
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="sm:col-span-2">
                    <p className="text-[9px] font-semibold text-[#102a55]">
                      Required skills (1–5 scale)
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-[#dce3ed] p-2">
                      <select
                        aria-label="Skill"
                        value={skillName}
                        onChange={(event) => setSkillName(event.target.value)}
                        className="h-7 min-w-32 rounded border border-[#e8edf4] px-2 text-[9px]"
                      >
                        <option value="">Select skill</option>
                        {catalog.map((skill) => (
                          <option key={skill.id} value={skill.name}>
                            {skill.name}
                          </option>
                        ))}
                      </select>
                      <select
                        aria-label="Required level"
                        value={skillLevelNum}
                        onChange={(event) =>
                          setSkillLevelNum(Number(event.target.value))
                        }
                        className="h-7 rounded border border-[#e8edf4] px-2 text-[9px]"
                      >
                        {SKILL_LEVEL_OPTIONS.map((opt) => (
                          <option key={opt.num} value={opt.num}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={addSkill}
                        disabled={
                          !skillName ||
                          skills.some((skill) => skill.name === skillName)
                        }
                        className="h-7 rounded border border-[#e8edf4] px-2 text-[9px] disabled:opacity-50"
                      >
                        Add skill
                      </button>
                      {skills.map((skill) => (
                        <button
                          key={skill.name}
                          type="button"
                          onClick={() =>
                            setSkills((current) =>
                              current.filter((entry) => entry.name !== skill.name),
                            )
                          }
                          className="rounded bg-[#edf4ff] px-2 py-1 text-[8px] font-medium text-[#2868e8]"
                        >
                          {skill.name} · {skill.level_num}/5 ({skill.required_level}) ×
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              {/* ── Scoring priority panel ─────────────────────────────── */}
              <section className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-[11px] font-semibold text-[#102a55]">
                      Scoring priority
                    </h2>
                    <p className="mt-0.5 text-[9px] text-[#71809a]">
                      Choose how to rank candidates when multiple people share similar skills.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowSliders((v) => !v)}
                    className="shrink-0 rounded border border-[#dce3ed] px-2.5 py-1 text-[9px] font-medium text-[#405675] hover:bg-[#f7f9fc]"
                  >
                    {showSliders ? 'Hide sliders' : 'Fine-tune →'}
                  </button>
                </div>

                {/* Preset buttons */}
                <div className="mt-3 flex flex-wrap gap-2">
                  {(Object.keys(SCORING_PRESETS) as ScoringPreset[]).map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => applyPreset(preset)}
                      title={SCORING_PRESETS[preset].description}
                      className={`rounded-full px-3 py-1 text-[9px] font-semibold transition-colors ${
                        activePreset === preset && !showSliders
                          ? 'bg-[#2868e8] text-white'
                          : 'border border-[#dce3ed] text-[#405675] hover:bg-[#f2f5fa]'
                      }`}
                    >
                      {SCORING_PRESETS[preset].label}
                    </button>
                  ))}
                  {showSliders && (
                    <span className="rounded-full border border-[#dce3ed] bg-[#f7f9fc] px-3 py-1 text-[9px] font-semibold text-[#71809a]">
                      Custom
                    </span>
                  )}
                </div>

                {/* Active preset description */}
                {!showSliders && (
                  <p className="mt-2 text-[9px] leading-relaxed text-[#71809a]">
                    {SCORING_PRESETS[activePreset].description}
                  </p>
                )}

                {/* Fine-tune sliders */}
                {showSliders && (
                  <div className="mt-4 space-y-3">
                    <p className="text-[8px] text-[#71809a]">
                      Weights are proportional — drag to shift emphasis. Total:{' '}
                      <span className="font-semibold text-[#102a55]">{Math.round(weightTotal)}</span>
                    </p>
                    {WEIGHT_LABELS.map(({ key, label, description }) => (
                      <div key={key}>
                        <div className="flex items-center justify-between">
                          <span
                            className="text-[9px] font-medium text-[#3b4f70]"
                            title={description}
                          >
                            {label}
                          </span>
                          <span className="text-[9px] font-semibold text-[#102a55]">
                            {Math.round(customWeights[key])}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={80}
                          step={1}
                          value={customWeights[key]}
                          onChange={(e) =>
                            updateCustomWeight(key, Number(e.target.value))
                          }
                          className="mt-1 h-1.5 w-full cursor-pointer accent-[#2868e8]"
                          aria-label={`${label} weight`}
                        />
                        {/* visual bar showing relative share */}
                        <div className="mt-0.5 h-1 w-full overflow-hidden rounded-full bg-[#eef1f5]">
                          <div
                            className="h-full rounded-full bg-[#2868e8] opacity-40"
                            style={{
                              width: `${weightTotal > 0 ? Math.round((customWeights[key] / weightTotal) * 100) : 0}%`,
                            }}
                          />
                        </div>
                      </div>
                    ))}
                    <div className="flex gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => applyPreset(activePreset)}
                        className="rounded border border-[#dce3ed] px-2.5 py-1 text-[9px] text-[#405675] hover:bg-[#f7f9fc]"
                      >
                        Reset to {SCORING_PRESETS[activePreset].label}
                      </button>
                    </div>
                  </div>
                )}

                {/* Compact weight summary chips */}
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {WEIGHT_LABELS.map(({ key, label }) => {
                    const w = activeScoringWeights[key]
                    const pct =
                      weightTotal > 0 ? Math.round((w / weightTotal) * 100) : 0
                    if (pct === 0) return null
                    return (
                      <span
                        key={key}
                        className="rounded-full bg-[#f2f5fa] px-2 py-0.5 text-[8px] text-[#526582]"
                      >
                        {label} {pct}%
                      </span>
                    )
                  })}
                </div>
              </section>
            </div>

            {/* ── Sidebar summary ───────────────────────────────────────── */}
            <aside className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
              <h2 className="text-[11px] font-medium text-[#102a55]">Search summary</h2>
              <Summary label="Project length" value={`${durationWeeks} weeks`} />
              <Summary
                label="Required people"
                value={`${exactHeadcount ? 'Exactly' : 'Up to'} ${headcount || '0'}`}
              />
              <Summary
                label="Weekly budget cap"
                value={
                  weeklyBudget === null
                    ? 'Not set'
                    : new Intl.NumberFormat('en-PK', {
                        style: 'currency',
                        currency: 'PKR',
                        maximumFractionDigits: 0,
                      }).format(weeklyBudget)
                }
              />
              <Summary label="Required skills" value={String(skills.length)} />
              <Summary label="Minimum level" value={selectedMinLevelLabel} />
              <Summary
                label="Must include / avoid"
                value={`${mustInclude.length} / ${avoid.length}`}
              />
              <Summary
                label="Scoring priority"
                value={
                  showSliders
                    ? 'Custom'
                    : SCORING_PRESETS[activePreset].label
                }
              />
            </aside>
          </div>
        )}
      </div>
    </AppShell>
  )
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between border-b border-[#eef1f5] py-3 last:border-0">
      <span className="text-[9px] text-[#71809a]">{label}</span>
      <span className="text-[9px] font-semibold text-[#102a55]">{value}</span>
    </div>
  )
}
