'use client'

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useRouter } from 'next/navigation'
import { AppShell } from '@/components/app-shell'
import { useWorkspacePermissions } from '@/hooks/use-workspace-permissions'

type Project = { id: number; name: string }
type Skill = { id: number; name: string }
type Employee = { id: number; name: string; role: string | null }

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

  useEffect(() => {
    let active = true
    fetch('/api/team-recommendations')
      .then(async (response) => {
        const body = await response.json()
        if (!response.ok || !body.success) throw new Error(body.message || 'Could not load projects and skills.')
        return body as { projects: Project[]; skills: Skill[]; employees?: Employee[] }
      })
      .then((body) => {
        if (!active) return
        setProjects(body.projects)
        setCatalog(body.skills)
        setEmployees(body.employees ?? [])
        setProjectId(String(body.projects[0]?.id ?? ''))
      })
      .catch((loadError: unknown) => {
        if (active) setError(loadError instanceof Error ? loadError.message : 'Could not load recommendations.')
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
      Math.ceil((Date.parse(`${deliveryEnd}T00:00:00Z`) - Date.parse(`${deliveryStart}T00:00:00Z`)) / 604800000),
    )
  }, [deliveryStart, deliveryEnd])
  const weeklyBudget = budgetCap ? Number(budgetCap) / Math.max(1, durationWeeks) : null

  const addSkill = () => {
    if (!skillName.trim() || skills.some((skill) => skill.name.trim().toLowerCase() === skillName.trim().toLowerCase())) return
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

  const employeeName = (id: number) => employees.find((employee) => employee.id === id)?.name ?? `#${id}`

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
    if (budgetCap && (!Number.isFinite(Number(budgetCap)) || Number(budgetCap) < 0 || Number(budgetCap) > 1000000000000)) {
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
          skills: skills.map((s) => ({
            name: s.name,
            required_level: s.required_level,
            level_num: s.level_num,
          })),
        }),
      })
      const body = await response.json()
      if (!response.ok || !body.success) throw new Error(body.message || 'Could not save team requirements.')
      router.push(`/team-recommendation/results?requirementId=${encodeURIComponent(body.requirement_id)}`)
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not save team requirements.')
    } finally {
      setSaving(false)
    }
  }

  const selectedMinLevelLabel =
    SKILL_LEVEL_OPTIONS.find((item) => item.num === Number(minLevel))?.label ?? '1 · Beginner'

  return (
    <AppShell active="Team Recommendation">
      <div className="mx-auto max-w-[1120px] px-5 py-6 md:px-7">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55]">Team requirements</h1>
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
          <p role="alert" className="mt-4 rounded-md border border-[#f1d3d7] bg-[#fff5f6] p-2 text-[10px] text-[#a12d3a]">
            {error}
          </p>
        )}
        {can('team_recommendations.assign') && (
          <div className="mt-6 grid grid-cols-1 items-start gap-4 lg:grid-cols-[1fr_214px]">
            <section className="rounded-xl border border-[#e8edf4] bg-white p-4 shadow-[0_3px_12px_rgba(33,59,95,.04)]">
              <div className="grid grid-cols-1 gap-x-3 gap-y-4 sm:grid-cols-2">
                <label className="text-[9px] font-semibold text-[#102a55]">
                  Project
                  <select
                    value={projectId}
                    onChange={(event) => setProjectId(event.target.value)}
                    className="mt-1 h-8 w-full rounded-md border border-[#dce3ed] px-2 text-[10px]"
                  >
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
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
                        onChange={(event) => setExactHeadcount(event.target.value === 'exact')}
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
                      setDeliveryDateOverrides((current) => ({ ...current, start: event.target.value }))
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
                      setDeliveryDateOverrides((current) => ({ ...current, end: event.target.value }))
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
                      className="h-7 min-w-32 rounded border border-[#e8edf4] px-2 text-[9px]"
                    >
                      <option value="">Select employee</option>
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
                      disabled={!mustPick}
                      className="h-7 rounded border border-[#e8edf4] px-2 text-[9px] disabled:opacity-50"
                    >
                      Add
                    </button>
                    {mustInclude.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setMustInclude((current) => current.filter((entry) => entry !== id))}
                        className="rounded bg-[#edf4ff] px-2 py-1 text-[8px] font-medium text-[#2868e8]"
                      >
                        {employeeName(id)} ×
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-[9px] font-semibold text-[#102a55]">Avoid</p>
                  <div className="mt-1 flex flex-wrap items-center gap-2 rounded-md border border-[#dce3ed] p-2">
                    <select
                      aria-label="Avoid employee"
                      value={avoidPick}
                      onChange={(event) => setAvoidPick(event.target.value)}
                      className="h-7 min-w-32 rounded border border-[#e8edf4] px-2 text-[9px]"
                    >
                      <option value="">Select employee</option>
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
                      disabled={!avoidPick}
                      className="h-7 rounded border border-[#e8edf4] px-2 text-[9px] disabled:opacity-50"
                    >
                      Add
                    </button>
                    {avoid.map((id) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setAvoid((current) => current.filter((entry) => entry !== id))}
                        className="rounded bg-[#fff5f6] px-2 py-1 text-[8px] font-medium text-[#a12d3a]"
                      >
                        {employeeName(id)} ×
                      </button>
                    ))}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <p className="text-[9px] font-semibold text-[#102a55]">Required skills (1–5 scale)</p>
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
                      onChange={(event) => setSkillLevelNum(Number(event.target.value))}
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
                      disabled={!skillName || skills.some((skill) => skill.name === skillName)}
                      className="h-7 rounded border border-[#e8edf4] px-2 text-[9px] disabled:opacity-50"
                    >
                      Add skill
                    </button>
                    {skills.map((skill) => (
                      <button
                        key={skill.name}
                        type="button"
                        onClick={() => setSkills((current) => current.filter((entry) => entry.name !== skill.name))}
                        className="rounded bg-[#edf4ff] px-2 py-1 text-[8px] font-medium text-[#2868e8]"
                      >
                        {skill.name} · {skill.level_num}/5 ({skill.required_level}) ×
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </section>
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
              <Summary label="Must include / avoid" value={`${mustInclude.length} / ${avoid.length}`} />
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