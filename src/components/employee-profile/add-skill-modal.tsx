'use client'

import { useState, type FormEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { Modal, inputCls, labelCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { cn } from '@/lib/utils'
import { skillLevels, type Skill, type SkillLevel } from '@/lib/people-data'

export function AddSkillModal({
  existing,
  saving,
  onClose,
  onSave,
}: {
  existing: Skill[]
  saving: boolean
  onClose: () => void
  onSave: (skill: Skill) => void
}) {
  const [name, setName] = useState('')
  const [level, setLevel] = useState<SkillLevel>('Intermediate')
  const [yearsExperience, setYearsExperience] = useState('0')
  const [certified, setCertified] = useState(false)
  const [projectsDone, setProjectsDone] = useState('0')
  const [error, setError] = useState('')

  function submit(e: FormEvent) {
    e.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) return setError('Enter a skill name.')
    if (trimmed.length > 40) return setError('Skill name must be 40 characters or fewer.')
    if (existing.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())) {
      return setError('This skill is already on the profile.')
    }
    const years = Number(yearsExperience)
    const projects = Number(projectsDone)
    if (yearsExperience.trim() === '' || !Number.isFinite(years) || years < 0) {
      return setError('Enter a non-negative number of years.')
    }
    if (
      projectsDone.trim() === '' ||
      !Number.isInteger(projects) ||
      projects < 0
    ) {
      return setError('Enter a non-negative whole number of projects.')
    }
    onSave({
      name: trimmed,
      level,
      yearsExperience: years,
      certified,
      projectsDone: projects,
    })
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Add skill"
      description="Add a skill and the proficiency level for this person."
      footer={
        <>
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="add-skill-form" className={primaryBtn} disabled={saving}>
            {saving ? 'Saving…' : 'Save skill'}
          </button>
        </>
      }
    >
      <form id="add-skill-form" onSubmit={submit} noValidate className="space-y-3">
        <div>
          <label htmlFor="skill-name" className={labelCls}>Skill</label>
          <input
            id="skill-name"
            autoFocus
            value={name}
            onChange={(e) => { setName(e.target.value); setError('') }}
            placeholder="e.g. TypeScript"
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="skill-level" className={labelCls}>Proficiency</label>
          <div className="relative">
            <select
              id="skill-level"
              value={level}
              onChange={(e) => setLevel(e.target.value as SkillLevel)}
              className={cn(inputCls, 'appearance-none pr-7')}
            >
              {skillLevels.map((l) => <option key={l}>{l}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
          </div>
        </div>
        <div>
          <label htmlFor="skill-years" className={labelCls}>Years of experience</label>
          <input
            id="skill-years"
            type="number"
            min={0}
            step="any"
            value={yearsExperience}
            onChange={(e) => { setYearsExperience(e.target.value); setError('') }}
            className={inputCls}
          />
        </div>
        <div>
          <label htmlFor="skill-projects" className={labelCls}>Projects done</label>
          <input
            id="skill-projects"
            type="number"
            min={0}
            step={1}
            value={projectsDone}
            onChange={(e) => { setProjectsDone(e.target.value); setError('') }}
            className={inputCls}
          />
        </div>
        <label className="flex items-center gap-2 text-[10px] text-[#405675]">
          <input
            type="checkbox"
            checked={certified}
            onChange={(e) => setCertified(e.target.checked)}
            className="size-3 accent-[#2868e8]"
          />
          Certified in this skill
        </label>
        {error && <p role="alert" className="text-[10px] text-[#ea5263]">{error}</p>}
      </form>
    </Modal>
  )
}