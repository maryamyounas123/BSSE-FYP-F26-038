'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ChevronDown, X } from 'lucide-react'
import { inputCls, labelCls, primaryBtn, secondaryBtn } from '@/components/modal'
import { cn } from '@/lib/utils'
import { WORKSPACE_ROLES, requiresEmployeeProfile, type WorkspaceRole } from '@/lib/roles'

export const roles = WORKSPACE_ROLES
export type Role = WorkspaceRole

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

export function InviteUserModal({
  open,
  onClose,
  onInvite,
  existingEmails,
  employees,
  availableRoles = roles,
}: {
  open: boolean
  onClose: () => void
  onInvite: (data: { name: string; email: string; password: string; role: Role; employeeId: number | null }) => Promise<void>
  existingEmails: string[]
  employees: { id: number; name: string }[]
  availableRoles?: readonly Role[]
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<Role>('Team Member')
  const [employeeId, setEmployeeId] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const close = useCallback(() => {
    if (saving) return
    setName('')
    setEmail('')
    setPassword('')
    setRole('Team Member')
    setEmployeeId('')
    setError(null)
    onClose()
  }, [onClose, saving])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, close])

  if (!open) return null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    const n = name.trim()
    const em = email.trim().toLowerCase()
    if (!n) return setError('Please enter a full name.')
    if (!EMAIL_RE.test(em)) return setError('Please enter a valid work email.')
    if (existingEmails.includes(em)) return setError('This email already has access.')
    if (password.length < 12) return setError('Use a password with at least 12 characters.')
    if (requiresEmployeeProfile(role) && !employeeId) return setError('Link this account to an employee profile.')
    setSaving(true)
    setError(null)
    try {
      await onInvite({
        name: n,
        email: em,
        password,
        role,
        employeeId: requiresEmployeeProfile(role) ? Number(employeeId) : null,
      })
      setName('')
      setEmail('')
      setPassword('')
      setRole('Team Member')
      setEmployeeId('')
      setSaving(false)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the account.')
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <button aria-label="Close dialog" className="absolute inset-0 bg-[#102a55]/30 backdrop-blur-[3px]" onClick={close} />
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby="invite-title"
        onSubmit={submit}
        noValidate
        className="relative w-full max-w-[430px] rounded-t-xl bg-white p-5 shadow-[0_20px_50px_rgba(16,42,85,.2)] sm:rounded-xl"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <span className="inline-block rounded-full bg-[#edf4ff] px-2 py-0.5 text-[7px] font-bold uppercase tracking-[.08em] text-[#2868e8]">Account</span>
            <h2 id="invite-title" className="mt-2 text-[16px] font-medium tracking-[-.02em] text-[#102a55]">Create user account</h2>
            <p className="mt-1 text-[10px] text-[#71809a]">Create credentials and assign the account a workspace role.</p>
          </div>
          <button type="button" onClick={close} aria-label="Close" className="grid size-7 place-items-center rounded-md border border-[#e8edf4] hover:bg-[#f5f7fb]">
            <X className="size-3.5 text-[#3b4f70]" />
          </button>
        </div>

        <div className="mt-5 space-y-4">
          <div>
            <label htmlFor="iu-name" className={labelCls}>Name</label>
            <input id="iu-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className={cn(inputCls, 'h-9')} />
          </div>
          <div>
            <label htmlFor="iu-email" className={labelCls}>Work email</label>
            <input id="iu-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@nexora.pk" className={cn(inputCls, 'h-9')} />
          </div>
          <div>
            <label htmlFor="iu-password" className={labelCls}>Initial password (12 characters minimum)</label>
            <input id="iu-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={cn(inputCls, 'h-9')} />
          </div>
          <div>
            <label htmlFor="iu-role" className={labelCls}>Role</label>
            <div className="relative">
              <select id="iu-role" value={role} onChange={(e) => {
                const nextRole = e.target.value as Role
                setRole(nextRole)
                if (!requiresEmployeeProfile(nextRole)) setEmployeeId('')
              }} className={cn(inputCls, 'h-9 appearance-none pr-7')}>
                {availableRoles.map((r) => <option key={r}>{r}</option>)}
              </select>
              <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
            </div>
          </div>
          {requiresEmployeeProfile(role) && (
            <div>
              <label htmlFor="iu-employee" className={labelCls}>Employee profile</label>
              <div className="relative">
                <select id="iu-employee" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={cn(inputCls, 'h-9 appearance-none pr-7')}>
                  <option value="">Select employee</option>
                  {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                </select>
                <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 size-3 -translate-y-1/2 text-[#71809a]" />
              </div>
            </div>
          )}
          {error && <p role="alert" className="text-[10px] text-[#ea5263]">{error}</p>}
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-[#e8edf4] pt-4">
          <button type="button" disabled={saving} className={secondaryBtn} onClick={close}>Cancel</button>
          <button type="submit" disabled={saving} className={primaryBtn}>{saving ? 'Creating…' : 'Create account'}</button>
        </div>
      </form>
    </div>
  )
}
