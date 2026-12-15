'use client'

import { useState, type FormEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { Modal, inputCls, labelCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { cn } from '@/lib/utils'
import {
  departments,
  type Employee,
  type EmployeePatch,
} from '@/lib/people-data'

type Errors = Partial<Record<'name' | 'role' | 'weeklyCapacity' | 'performanceRating', string>>

export function EditProfileModal({
  employee,
  saving,
  onClose,
  onSave,
}: {
  employee: Employee
  saving: boolean
  onClose: () => void
  onSave: (patch: EmployeePatch) => void
}) {
  const [name, setName] = useState(employee.name)
  const [role, setRole] = useState(employee.role)
  const [department, setDepartment] = useState(employee.department)
  const [capacity, setCapacity] = useState(String(employee.weeklyCapacity))
  const [performanceRating, setPerformanceRating] = useState(
    employee.performanceRating?.toString() ?? '',
  )
  const [errors, setErrors] = useState<Errors>({})

  const departmentOptions = departments.includes(employee.department) ? departments : [employee.department, ...departments]

  function submit(e: FormEvent) {
    e.preventDefault()
    const next: Errors = {}
    const cap = Number(capacity)
    const rating =
      performanceRating.trim() === '' ? null : Number(performanceRating)

    if (!name.trim()) next.name = 'Name is required.'
    if (!role.trim()) next.role = 'Role is required.'
    if (capacity.trim() === '' || !Number.isFinite(cap) || cap < 1 || cap > 168) next.weeklyCapacity = 'Enter hours between 1 and 168.'
    if (
      rating !== null &&
      (!Number.isFinite(rating) ||
        rating < 1 ||
        rating > 5 ||
        !Number.isInteger(rating * 2))
    ) {
      next.performanceRating = 'Enter a rating from 1 to 5 in 0.5 increments.'
    }

    setErrors(next)
    if (Object.keys(next).length > 0) return

    onSave({
      name: name.trim(),
      role: role.trim(),
      department,
      weeklyCapacity: cap,
      performanceRating: rating,
    })
  }

  const field = (key: keyof Errors) => ({
    'aria-invalid': errors[key] ? (true as const) : undefined,
    'aria-describedby': errors[key] ? `err-${key}` : undefined,
  })
  const err = (key: keyof Errors) =>
    errors[key] ? <p id={`err-${key}`} className="mt-1 text-[10px] text-[#ea5263]">{errors[key]}</p> : null

  return (
    <Modal
      open
      onClose={onClose}
      width="max-w-[520px]"
      title="Edit profile"
      description={`Update details for ${employee.name}. Employee ID ${employee.employeeId} cannot be changed.`}
      footer={
        <>
          <button type="button" className={secondaryBtn} onClick={onClose} disabled={saving}>Cancel</button>
          <button type="submit" form="edit-profile-form" className={primaryBtn} disabled={saving}>
            {saving ? 'Saving…' : 'Save changes'}
          </button>
        </>
      }
    >
      <form id="edit-profile-form" onSubmit={submit} noValidate className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label htmlFor="ep-name" className={labelCls}>Full name</label>
          <input id="ep-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} className={cn(inputCls, errors.name && 'border-[#ea5263]')} {...field('name')} />
          {err('name')}
        </div>
        <div>
          <label htmlFor="ep-role" className={labelCls}>Role</label>
          <input id="ep-role" value={role} onChange={(e) => setRole(e.target.value)} className={cn(inputCls, errors.role && 'border-[#ea5263]')} {...field('role')} />
          {err('role')}
        </div>
        <div>
          <label htmlFor="ep-dept" className={labelCls}>Department</label>
          <div className="relative">
            <select id="ep-dept" value={department} onChange={(e) => setDepartment(e.target.value)} className={cn(inputCls, 'appearance-none pr-7')}>
              {departmentOptions.map((d) => <option key={d}>{d}</option>)}
            </select>
            <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
          </div>
        </div>
        <div>
          <label htmlFor="ep-cap" className={labelCls}>Weekly capacity (hours)</label>
          <input id="ep-cap" type="number" inputMode="decimal" min={1} max={168} value={capacity} onChange={(e) => setCapacity(e.target.value)} className={cn(inputCls, errors.weeklyCapacity && 'border-[#ea5263]')} {...field('weeklyCapacity')} />
          {err('weeklyCapacity')}
        </div>
        {employee.canManage && (
          <div>
            <label htmlFor="ep-performance" className={labelCls}>Performance rating (optional)</label>
            <input
              id="ep-performance"
              type="number"
              inputMode="decimal"
              min={1}
              max={5}
              step={0.5}
              value={performanceRating}
              onChange={(e) => setPerformanceRating(e.target.value)}
              className={cn(inputCls, errors.performanceRating && 'border-[#ea5263]')}
              {...field('performanceRating')}
            />
            {err('performanceRating')}
          </div>
        )}
      </form>
    </Modal>
  )
}