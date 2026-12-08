'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Copy, MailPlus, Search, Trash2, Users, UserRoundPlus } from 'lucide-react'
import { AppShell } from '@/components/app-shell'
import { InviteUserModal, roles, type Role } from '@/components/invite-user-modal'
import { Toast, cardCls, inputCls } from '@/components/modal'
import { cn } from '@/lib/utils'
import { requiresEmployeeProfile } from '@/lib/roles'

type User = {
  id: number
  name: string
  email: string
  role: Role
  status: 'Active' | 'Disabled' | 'Inactive'
  employee_id: number | null
  employee_name: string | null
}

type EmployeeOption = {
  id: number
  name: string
}

type WorkspaceInvite = {
  id: number
  email: string
  role: Role
  status: 'Pending' | 'Accepted' | 'Revoked'
  employee_id: number | null
  employee_name: string | null
  expired: boolean
  created_at: string
  expires_at: string | null
}

async function responseJson<T>(response: Response): Promise<T> {
  const body: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const message =
      body &&
      typeof body === 'object' &&
      'message' in body &&
      typeof body.message === 'string'
        ? body.message
        : 'The request could not be completed.'

    throw new Error(message)
  }

  return body as T
}

async function fetchAccountData(): Promise<{
  users: User[]
  employees: EmployeeOption[]
  invites: WorkspaceInvite[]
  canManage: boolean
  canManageRoles: boolean
  isAdmin: boolean
  customRoles: string[]
}> {
  const [permissionResponse, sessionResponse] = await Promise.all([
    fetch('/api/me/permissions', { cache: 'no-store' }),
    fetch('/api/auth/session', { cache: 'no-store' }),
  ])
  const permissionData = await responseJson<{ permissions: string[]; role: Role }>(permissionResponse)
  const sessionData = await responseJson<{ user: { role: Role } }>(sessionResponse)
  const granted = new Set(permissionData.permissions)

  const [usersResponse, employeesResponse, invitesResponse, customRolesResponse] = await Promise.all([
    fetch('/api/users', { cache: 'no-store' }),
    granted.has('people.view') ? fetch('/api/employees', { cache: 'no-store' }) : Promise.resolve(null),
    fetch('/api/onboarding/invites', { cache: 'no-store' }),
    granted.has('users.roles.manage') ? fetch('/api/custom-roles', { cache: 'no-store' }) : Promise.resolve(null),
  ])

  const [usersBody, invitesBody] = await Promise.all([
    responseJson<{ users: User[] }>(usersResponse),
    responseJson<{ invites: WorkspaceInvite[] }>(invitesResponse),
  ])
  let employees: EmployeeOption[] = []
  let customRoles: string[] = []
  if (customRolesResponse?.ok) {
    const customBody = await responseJson<{ roles: Array<{ name: string }> }>(customRolesResponse)
    customRoles = customBody.roles.map((item) => item.name)
  }
  if (employeesResponse?.ok) {
    const employeesBody = await responseJson<{ employees: Array<{ id: number | string; name: string }> }>(employeesResponse)
    employees = employeesBody.employees.map((employee) => ({ id: Number(employee.id), name: employee.name }))
  }

  return {
    users: usersBody.users,
    employees,
    invites: invitesBody.invites ?? [],
    canManage: granted.has('users.manage'),
    canManageRoles: granted.has('users.roles.manage'),
    isAdmin: sessionData.user.role === 'Admin',
    customRoles,
  }
}

export default function UsersPage() {
  const [users, setUsers] = useState<User[]>([])
  const [employees, setEmployees] = useState<EmployeeOption[]>([])
  const [invites, setInvites] = useState<WorkspaceInvite[]>([])
  const [canManage, setCanManage] = useState(false)
  const [canManageRoles, setCanManageRoles] = useState(false)
  const [isAdmin, setIsAdmin] = useState(false)
  const [customRoles, setCustomRoles] = useState<string[]>([])
  const [loadError, setLoadError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState<Role>('Team Member')
  const [inviteEmployeeId, setInviteEmployeeId] = useState('')
  const [inviteUrl, setInviteUrl] = useState<string | null>(null)
  const [inviteBusy, setInviteBusy] = useState(false)
  const [pendingRoleChange, setPendingRoleChange] = useState<{ userId: number; role: Role; employeeId: string } | null>(null)
  const [toast, setToast] = useState<string | null>(null)

  const availableRoles = [...roles, ...customRoles] as Role[]

  const reload = useCallback(async () => {
    const data = await fetchAccountData()

    setUsers(data.users)
    setEmployees(data.employees)
    setInvites(data.invites)
    setCanManage(data.canManage)
    setCanManageRoles(data.canManageRoles)
    setIsAdmin(data.isAdmin)
    setCustomRoles(data.customRoles)
    setLoadError(null)
  }, [])

  useEffect(() => {
    let active = true

    fetchAccountData()
      .then((data) => {
        if (!active) return

        setUsers(data.users)
        setEmployees(data.employees)
        setInvites(data.invites)
        setCanManage(data.canManage)
        setCanManageRoles(data.canManageRoles)
        setIsAdmin(data.isAdmin)
        setCustomRoles(data.customRoles)
        setLoadError(null)
      })
      .catch((error: unknown) => {
        if (!active) return

        setLoadError(
          error instanceof Error
            ? error.message
            : 'Could not load user accounts.',
        )
      })

    return () => {
      active = false
    }
  }, [])

  const filteredUsers = useMemo(() => {
    const normalized = query.trim().toLowerCase()

    return users.filter(
      (user) =>
        !normalized ||
        user.name.toLowerCase().includes(normalized) ||
        user.email.toLowerCase().includes(normalized) ||
        user.role.toLowerCase().includes(normalized) ||
        (user.employee_name ?? '').toLowerCase().includes(normalized),
    )
  }, [users, query])

  const linkedEmployeeIds = useMemo(
    () =>
      new Set(
        users
          .filter((user) => user.employee_id !== null)
          .map((user) => Number(user.employee_id)),
      ),
    [users],
  )

  const employeesWithoutAccounts = useMemo(
    () =>
      employees.filter((employee) => !linkedEmployeeIds.has(employee.id)),
    [employees, linkedEmployeeIds],
  )

  async function updateUser(userId: number, changes: { role?: Role; status?: 'Active' | 'Disabled'; employee_id?: number | null }) {
    try {
      const response = await fetch(`/api/users/${userId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(changes),
      })
      await responseJson(response)
      await reload()
      setToast('User access updated successfully.')
    } catch (error) {
      await reload().catch(() => undefined)
      setToast(error instanceof Error ? error.message : 'Could not update user access.')
    }
  }

  async function deleteUserAccount(targetUser: User) {
    const confirmed = window.confirm(
      `Delete login account for "${targetUser.name}" (${targetUser.email})?${
        targetUser.employee_name
          ? ` Their linked employee profile "${targetUser.employee_name}" will become available to link again.`
          : ''
      }`,
    )
    if (!confirmed) return

    try {
      const response = await fetch(`/api/users/${targetUser.id}`, {
        method: 'DELETE',
      })
      await responseJson(response)
      await reload()
      setToast('User account deleted.')
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not delete user account.')
    }
  }

  async function handleCreateAccount(data: {
    name: string
    email: string
    password: string
    role: Role
    employeeId: number | null
  }) {
    const response = await fetch('/api/users', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: data.name,
        email: data.email,
        password: data.password,
        role: data.role,
        employee_id: data.employeeId,
      }),
    })
    const result = await responseJson<{ message?: string }>(response)
    await reload()
    setToast(result.message ?? 'User account created and email sent.')
  }

  async function sendInvitation(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setInviteBusy(true)
    try {
      if (requiresEmployeeProfile(inviteRole) && !inviteEmployeeId) {
        setToast('Create the employee profile in People first, then select it here.')
        setInviteBusy(false)
        return
      }
      const response = await fetch('/api/onboarding/invites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: inviteEmail.trim().toLowerCase(),
          role: inviteRole,
          employee_id: requiresEmployeeProfile(inviteRole) && inviteEmployeeId ? Number(inviteEmployeeId) : null,
        }),
      })
      const result = await responseJson<{ inviteUrl?: string; emailSent?: boolean; message?: string }>(response)
      setInviteUrl(result.inviteUrl ?? null)
      setToast(result.emailSent ? 'Invitation email sent.' : result.message ?? 'Invitation created. Copy the link to share it.')
      setInviteEmail('')
      setInviteEmployeeId('')
      await reload()
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not send invitation.')
    } finally {
      setInviteBusy(false)
    }
  }

  async function revokeInvite(inviteId: number) {
    try {
      const response = await fetch(`/api/onboarding/invites?id=${inviteId}`, { method: 'DELETE' })
      await responseJson(response)
      await reload()
      setToast('Invitation revoked.')
    } catch (error) {
      setToast(error instanceof Error ? error.message : 'Could not revoke invitation.')
    }
  }

  return (
    <AppShell active="User Management">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">
              Users and roles
            </h1>

            <p className="mt-1 text-[11px] text-[#71809a]">
              Manage login accounts and their linked employee profiles.
            </p>
          </div>

          {canManage && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setCreateOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[#2868e8] px-3 text-[10px] font-semibold text-white hover:bg-[#1f56c7]"
              >
                <UserRoundPlus className="size-3.5" /> Create user & send email
              </button>
              <button type="button" onClick={() => setInviteOpen(true)} className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#dfe7f1] bg-white px-3 text-[10px] font-semibold text-[#3b4f70]"><MailPlus className="size-3.5" /> Invite by email</button>
            </div>
          )}
        </div>

        {loadError ? (
          <div
            role="alert"
            className={cn(cardCls, 'mt-6 text-[11px] text-[#ea5263]')}
          >
            {loadError}

            <button
              type="button"
              onClick={() => {
                setLoadError(null)
                reload().catch((error: unknown) => {
                  setLoadError(
                    error instanceof Error
                      ? error.message
                      : 'Could not load data.',
                  )
                })
              }}
              className="ml-3 font-semibold underline"
            >
              Try again
            </button>
          </div>
        ) : (
          <>
            <section className={cn(cardCls, 'mt-6 p-0')}>
              <div className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-[13px] font-semibold text-[#102a55]">
                    Login accounts
                  </h2>
                  <p className="mt-1 text-[10px] text-[#71809a]">
                    People who have a workspace user account.
                  </p>
                </div>

                <label className="relative w-full sm:w-[260px]">
                  <span className="sr-only">Search users</span>
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[#8290a5]" />

                  <input
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Search users"
                    className={cn(inputCls, 'pl-8')}
                  />
                </label>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-left">
                  <thead className="bg-[#f7f9fc]">
                    <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
                      <th className="px-4 py-2.5">User</th>
                      <th className="px-4 py-2.5">Email</th>
                      <th className="px-4 py-2.5">Role</th>
                      <th className="px-4 py-2.5">Employee profile</th>
                      <th className="px-4 py-2.5">Status</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>

                  <tbody>
                    {filteredUsers.map((user) => (
                      <tr
                        key={user.id}
                        className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70]"
                      >
                        <td className="px-4 py-2.5 font-semibold text-[#102a55]">
                          {user.name}
                        </td>

                        <td className="px-4 py-2.5">{user.email}</td>

                        <td className="px-4 py-2.5">
                          <select
                            aria-label={`Role for ${user.name}`}
                            value={user.role}
                            disabled={!canManage || !canManageRoles || user.id === 0 || (!isAdmin && user.role === 'Admin')}
                            onChange={(event) => {
                              const nextRole = event.target.value as Role
                              if (requiresEmployeeProfile(nextRole) && user.employee_id === null) {
                                setPendingRoleChange({ userId: user.id, role: nextRole, employeeId: '' })
                              } else {
                                void updateUser(user.id, { role: nextRole })
                              }
                            }}
                            className="h-7 rounded-md border border-[#e8edf4] bg-white px-2 text-[9px] text-[#3b4f70] outline-none focus:ring-2 focus:ring-[#dce8ff]"
                          >
                            {availableRoles.filter((role) => isAdmin || role !== 'Admin' || role === user.role).map((role) => <option key={role} value={role}>{role}</option>)}
                          </select>
                        </td>

                        <td className="px-4 py-2.5">
                          {user.employee_name ?? 'Not linked'}
                        </td>

                        <td className="px-4 py-2.5">
                          <select
                            aria-label={`Status for ${user.name}`}
                            value={user.status === 'Inactive' ? 'Disabled' : user.status}
                            disabled={!canManage || (!isAdmin && user.role === 'Admin')}
                            onChange={(event) => void updateUser(user.id, { status: event.target.value as 'Active' | 'Disabled' })}
                            className={cn('h-7 rounded-md border px-2 text-[9px] outline-none', user.status === 'Active' ? 'border-[#c9f1dd] bg-[#e8fbf2] text-[#0f9a6b]' : 'border-[#ffd6d9] bg-[#fff0f1] text-[#ea5263]')}
                          >
                            <option value="Active">Active</option>
                            <option value="Disabled">Disabled</option>
                          </select>
                        </td>

                        <td className="px-4 py-2.5 text-right">
                          {canManage && (isAdmin || user.role !== 'Admin') && (
                            <button
                              type="button"
                              aria-label={`Delete ${user.name}`}
                              onClick={() => void deleteUserAccount(user)}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-[9px] font-medium text-[#ea5263] hover:bg-[#fff0f1]"
                            >
                              <Trash2 className="size-3.5" />
                              Delete
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {filteredUsers.length === 0 && (
                  <div className="flex flex-col items-center gap-2 border-t border-[#e8edf4] px-4 py-10 text-center">
                    <Users className="size-5 text-[#a7b1c1]" />

                    <p className="text-[11px] font-medium text-[#102a55]">
                      No user accounts found
                    </p>
                  </div>
                )}
              </div>
            </section>

            <section className={cn(cardCls, 'mt-5 p-0')}>
              <div className="flex items-center justify-between gap-3 p-4">
                <div>
                  <h2 className="text-[13px] font-semibold text-[#102a55]">Pending invitations</h2>
                  <p className="mt-1 text-[10px] text-[#71809a]">Invited people appear here until they activate their workspace account.</p>
                </div>
                <span className="rounded-full bg-[#fff7e8] px-2.5 py-1 text-[9px] font-semibold text-[#b7791f]">{invites.filter((invite) => invite.status === 'Pending').length}</span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[620px] text-left">
                  <thead className="bg-[#f7f9fc]"><tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]"><th className="px-4 py-2.5">Email</th><th className="px-4 py-2.5">Role</th><th className="px-4 py-2.5">Status</th><th className="px-4 py-2.5">Expires</th><th className="px-4 py-2.5">Action</th></tr></thead>
                  <tbody>{invites.filter((invite) => invite.status === 'Pending').map((invite) => {
                    const expired = invite.expired
                    return <tr key={invite.id} className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70]">
                      <td className="px-4 py-3 font-semibold text-[#102a55]">{invite.email}</td>
                      <td className="px-4 py-3">{invite.role}</td>
                      <td className="px-4 py-3"><span className={cn('rounded-full px-2 py-1 text-[8px] font-semibold', expired ? 'bg-[#fff0f1] text-[#c53c4c]' : 'bg-[#fff7e8] text-[#b7791f]')}>{expired ? 'Expired' : 'Pending'}</span></td>
                      <td className="px-4 py-3">{invite.expires_at ? new Date(invite.expires_at).toLocaleString() : '—'}</td>
                      <td className="px-4 py-3">{canManage && (isAdmin || invite.role !== 'Admin') && <button type="button" onClick={() => void revokeInvite(invite.id)} className="font-semibold text-[#c53c4c] hover:underline">Revoke</button>}</td>
                    </tr>
                  })}</tbody>
                </table>
                {invites.filter((invite) => invite.status === 'Pending').length === 0 && <p className="border-t border-[#e8edf4] px-4 py-8 text-center text-[10px] text-[#71809a]">No pending invitations.</p>}
              </div>
            </section>

            <section className={cn(cardCls, 'mt-5 p-0')}>
              <div className="flex items-center justify-between gap-3 p-4">
                <div>
                  <h2 className="text-[13px] font-semibold text-[#102a55]">
                    Employee profiles without login accounts
                  </h2>

                  <p className="mt-1 text-[10px] text-[#71809a]">
                    These employees exist in People but are not linked to a
                    workspace login account.
                  </p>
                </div>

                <span className="rounded-full bg-[#edf4ff] px-2.5 py-1 text-[9px] font-semibold text-[#2868e8]">
                  {employeesWithoutAccounts.length}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[420px] text-left">
                  <thead className="bg-[#f7f9fc]">
                    <tr className="text-[8px] font-bold uppercase tracking-[.08em] text-[#71809a]">
                      <th className="px-4 py-2.5">Employee</th>
                      <th className="px-4 py-2.5">Profile ID</th>
                      <th className="px-4 py-2.5">Account status</th>
                    </tr>
                  </thead>

                  <tbody>
                    {employeesWithoutAccounts.map((employee) => (
                      <tr
                        key={employee.id}
                        className="border-t border-[#e8edf4] text-[10px] text-[#3b4f70]"
                      >
                        <td className="px-4 py-3 font-semibold text-[#102a55]">
                          {employee.name}
                        </td>

                        <td className="px-4 py-3">#{employee.id}</td>

                        <td className="px-4 py-3">
                          <span className="rounded-full bg-[#fff7e8] px-2 py-1 text-[8px] font-semibold text-[#b7791f]">
                            No login account
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>

                {employeesWithoutAccounts.length === 0 && (
                  <div className="flex flex-col items-center gap-2 border-t border-[#e8edf4] px-4 py-8 text-center">
                    <UserRoundPlus className="size-5 text-[#a7b1c1]" />

                    <p className="text-[11px] font-medium text-[#102a55]">
                      All employee profiles are linked to accounts
                    </p>
                  </div>
                )}
              </div>
            </section>
          </>
        )}
      </div>

      {inviteOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102a55]/30 p-4">
          <form onSubmit={sendInvitation} className="w-full max-w-[420px] rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-[15px] font-semibold text-[#102a55]">Invite a workspace user</h2>
            <p className="mt-1 text-[10px] text-[#71809a]">An email with a one-time activation link will be sent. The link expires in 7 days. For staff roles, first create the employee profile in People, then link it to the invitation.</p>
            <label className="mt-4 block text-[9px] font-semibold text-[#71809a]">Email address<input required type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} className={cn(inputCls, 'mt-1')} placeholder="colleague@company.com" /></label>
            <label className="mt-3 block text-[9px] font-semibold text-[#71809a]">Workspace role<select value={inviteRole} onChange={(e) => { setInviteRole(e.target.value as Role); setInviteEmployeeId('') }} className={cn(inputCls, 'mt-1')}>{(isAdmin ? availableRoles : canManageRoles ? availableRoles.filter((role) => role !== 'Admin') : (['Team Member'] as Role[])).map((r) => <option key={r}>{r}</option>)}</select></label>
            {requiresEmployeeProfile(inviteRole) && <label className="mt-3 block text-[9px] font-semibold text-[#71809a]">Employee profile<select value={inviteEmployeeId} onChange={(e) => setInviteEmployeeId(e.target.value)} className={cn(inputCls, 'mt-1')}><option value="">Select an employee profile</option>{employeesWithoutAccounts.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}</select></label>}
            {inviteUrl && <div className="mt-3 rounded-md bg-[#f7f9fc] p-3"><p className="text-[9px] font-semibold text-[#3b4f70]">Invitation link</p><p className="mt-1 break-all text-[9px] text-[#71809a]">{inviteUrl}</p><button type="button" onClick={() => { void navigator.clipboard.writeText(inviteUrl); setToast('Invitation link copied.') }} className="mt-2 inline-flex items-center gap-1 text-[9px] font-semibold text-[#2868e8]"><Copy className="size-3" /> Copy link</button></div>}
            <div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => { setInviteOpen(false); setInviteUrl(null) }} className="h-8 rounded-md border border-[#dfe7f1] px-3 text-[10px] font-semibold text-[#3b4f70]">Close</button><button disabled={inviteBusy} className="h-8 rounded-md bg-[#2868e8] px-3 text-[10px] font-semibold text-white disabled:opacity-50">{inviteBusy ? 'Sending…' : 'Send invitation'}</button></div>
          </form>
        </div>
      )}

      {pendingRoleChange && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#102a55]/30 p-4">
          <div className="w-full max-w-[420px] rounded-xl bg-white p-5 shadow-xl">
            <h2 className="text-[15px] font-semibold text-[#102a55]">Link an employee profile</h2>
            <p className="mt-1 text-[10px] text-[#71809a]">This workspace role requires an employee profile. Create the employee in People first if it is not listed.</p>
            <label className="mt-4 block text-[9px] font-semibold text-[#71809a]">Employee profile
              <select value={pendingRoleChange.employeeId} onChange={(event) => setPendingRoleChange((current) => current ? { ...current, employeeId: event.target.value } : current)} className={cn(inputCls, 'mt-1')}>
                <option value="">Select employee profile</option>
                {employeesWithoutAccounts.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
              </select>
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setPendingRoleChange(null)} className="h-8 rounded-md border border-[#dfe7f1] px-3 text-[10px] font-semibold text-[#3b4f70]">Cancel</button>
              <button type="button" disabled={!pendingRoleChange.employeeId} onClick={async () => { const pending = pendingRoleChange; await updateUser(pending.userId, { role: pending.role, employee_id: Number(pending.employeeId) }); setPendingRoleChange(null) }} className="h-8 rounded-md bg-[#2868e8] px-3 text-[10px] font-semibold text-white disabled:opacity-50">Link and assign role</button>
            </div>
          </div>
        </div>
      )}

      <InviteUserModal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onInvite={handleCreateAccount}
        existingEmails={users.map((u) => u.email.toLowerCase())}
        employees={employeesWithoutAccounts}
        availableRoles={isAdmin ? availableRoles : canManageRoles ? availableRoles.filter((r) => r !== 'Admin') : (['Team Member'] as Role[])}
      />

      <Toast message={toast} onClose={() => setToast(null)} />
    </AppShell>
  )
}