
'use client'

import { useEffect, useMemo, useState } from 'react'
import { AppShell } from '@/components/app-shell'
import { Toast } from '@/components/modal'
import { WORKSPACE_ROLES, type WorkspaceRole } from '@/lib/roles'
import type { PermissionKey } from '@/lib/permission-catalog'

type Permission = {
  key: string
  label: string
  area: string
}

type UserOption = {
  id: number
  name: string
  email: string
  role: string
  status: string
}

type RoleOverride = {
  role: string
  permission_key: string
  allowed: boolean
}

type UserOverride = {
  user_id: number
  permission_key: string
  effect: 'allow' | 'deny'
}

type PermissionsResponse = {
  roles: string[]
  permissions: Permission[]
  roleOverrides: RoleOverride[]
  userOverrides: UserOverride[]
  users: UserOption[]
}

type RoleDraft = {
  role: string
  permissionKey: string
  allowed: boolean
}

type UserDraft = {
  userId: number
  permissionKey: string
  effect: 'allow' | 'deny' | 'inherit'
}

async function readResponse<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null)

  if (!response.ok) {
    throw new Error(body?.message || 'Could not complete the request.')
  }

  return body as T
}

function normalizeData(result: PermissionsResponse): PermissionsResponse {
  return {
    ...result,
    roleOverrides: (result.roleOverrides ?? []).map((item) => ({
      ...item,
      allowed:
        item.allowed === true ||
        (item.allowed as unknown) === 't' ||
        (item.allowed as unknown) === 'true' ||
        (item.allowed as unknown) === 1,
    })),
    userOverrides: result.userOverrides ?? [],
    users: result.users ?? [],
    permissions: result.permissions ?? [],
    roles: result.roles ?? [],
  }
}

export default function PermissionsPage() {
  const [data, setData] = useState<PermissionsResponse | null>(null)
  const [scope, setScope] = useState<'role' | 'user'>('role')
  const [selectedRole, setSelectedRole] =
    useState<string>('Team Member')
  const [selectedUserId, setSelectedUserId] = useState('')

  const [roleDrafts, setRoleDrafts] = useState<RoleDraft[]>([])
  const [userDrafts, setUserDrafts] = useState<UserDraft[]>([])

  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const [newRoleName, setNewRoleName] = useState('')
  const [newRoleDescription, setNewRoleDescription] = useState('')
  const [isCreatingRole, setIsCreatingRole] = useState(false)

  const hasUnsavedChanges =
    roleDrafts.length > 0 || userDrafts.length > 0

  useEffect(() => {
    let active = true

    async function load() {
      try {
        const response = await fetch('/api/permissions', {
          method: 'GET',
          cache: 'no-store',
          headers: { Accept: 'application/json' },
        })

        const result = normalizeData(
          await readResponse<PermissionsResponse>(response),
        )

        if (!active) return

        setData(result)

        setSelectedUserId(
          String(
            result.users.find((item) => item.role !== 'Admin')?.id ?? '',
          ),
        )

        setError(null)
      } catch (reason) {
        if (!active) return

        setError(
          reason instanceof Error
            ? reason.message
            : 'Could not load permissions.',
        )
      }
    }

    void load()

    return () => {
      active = false
    }
  }, [])

  const grouped = useMemo(() => {
    const groups = new Map<string, Permission[]>()

    for (const permission of data?.permissions ?? []) {
      const current = groups.get(permission.area) ?? []
      current.push(permission)
      groups.set(permission.area, current)
    }

    return [...groups.entries()]
  }, [data])

  const selectedUser = data?.users.find(
    (item) => String(item.id) === selectedUserId,
  )

  function getRoleAllowed(permissionKey: string): boolean {
    const draft = roleDrafts.find(
      (item) =>
        item.role === selectedRole &&
        item.permissionKey === permissionKey,
    )

    if (draft !== undefined) return draft.allowed

    const savedOverride = data?.roleOverrides.find(
      (item) =>
        item.role === selectedRole &&
        item.permission_key === permissionKey,
    )

    if (savedOverride !== undefined) return savedOverride.allowed

    // The Permissions screen is an explicit configuration surface: do not
    // visually preselect code defaults. Only tenant-saved overrides appear
    // checked; effective runtime defaults remain handled by the permission
    // resolver until an Admin explicitly saves this role's configuration.
    return false
  }

  function getUserEffect(
    permissionKey: string,
  ): 'allow' | 'deny' | 'inherit' {
    const userId = Number(selectedUserId)

    const draft = userDrafts.find(
      (item) =>
        item.userId === userId &&
        item.permissionKey === permissionKey,
    )

    if (draft !== undefined) return draft.effect

    const savedOverride = data?.userOverrides.find(
      (item) =>
        item.user_id === userId &&
        item.permission_key === permissionKey,
    )

    return savedOverride?.effect ?? 'inherit'
  }

  function updateRoleDraft(permissionKey: string, allowed: boolean) {
    const role = selectedRole

    setRoleDrafts((current) => {
      const updated = current.filter(
        (item) =>
          !(
            item.role === role &&
            item.permissionKey === permissionKey
          ),
      )

      return [
        ...updated,
        {
          role,
          permissionKey,
          allowed,
        },
      ]
    })

    setToast(null)
  }

  function updateUserDraft(
    permissionKey: string,
    effect: 'allow' | 'deny' | 'inherit',
  ) {
    const userId = Number(selectedUserId)

    setUserDrafts((current) => {
      const updated = current.filter(
        (item) =>
          !(
            item.userId === userId &&
            item.permissionKey === permissionKey
          ),
      )

      return [
        ...updated,
        {
          userId,
          permissionKey,
          effect,
        },
      ]
    })

    setToast(null)
  }

  function cancelChanges() {
    setRoleDrafts([])
    setUserDrafts([])
    setToast('Unsaved changes discarded.')
  }

  function trySetScope(nextScope: 'role' | 'user') {
    if (nextScope === scope) return

    if (hasUnsavedChanges) {
      if (
        !window.confirm(
          'You have unsaved permission changes. Discard them and switch?',
        )
      ) {
        return
      }

      setRoleDrafts([])
      setUserDrafts([])
    }

    setScope(nextScope)
  }

  function trySetSelectedRole(nextRole: string) {
    if (nextRole === selectedRole) return

    if (roleDrafts.length > 0) {
      if (
        !window.confirm(
          'You have unsaved changes for this role. Discard them and switch?',
        )
      ) {
        return
      }

      setRoleDrafts([])
    }

    setSelectedRole(nextRole)
  }

  function trySetSelectedUserId(nextId: string) {
    if (nextId === selectedUserId) return

    if (userDrafts.length > 0) {
      if (
        !window.confirm(
          'You have unsaved changes for this user. Discard them and switch?',
        )
      ) {
        return
      }

      setUserDrafts([])
    }

    setSelectedUserId(nextId)
  }

  async function createCustomRole() {
    if (!data || isCreatingRole) return
    const name = newRoleName.trim()
    if (name.length < 2) { setToast('Custom role name must contain at least 2 characters.'); return }
    setIsCreatingRole(true)
    setToast(null)
    try {
      const response = await fetch('/api/custom-roles', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ name, description: newRoleDescription.trim() }), cache: 'no-store',
      })
      const result = await readResponse<{ role: { name: string } }>(response)
      setData((current) => current ? { ...current, roles: [...current.roles, result.role.name].sort((a, b) => a.localeCompare(b)) } : current)
      setSelectedRole(result.role.name)
      setNewRoleName('')
      setNewRoleDescription('')
      setToast('Custom role created. Configure its permissions below, then save them.')
    } catch (reason) {
      setToast(reason instanceof Error ? reason.message : 'Could not create custom role.')
    } finally { setIsCreatingRole(false) }
  }

  async function saveChanges() {
    if (!data || isSaving) return

    if (scope === 'user' && !selectedUserId) {
      setToast('Please select a user first.')
      return
    }

    // Save the complete visible permission state,
    // including permissions that are still at their defaults.
    const roleChanges: RoleDraft[] =
      scope === 'role'
        ? data.permissions.map((permission) => ({
            role: selectedRole,
            permissionKey: permission.key,
            allowed: getRoleAllowed(permission.key),
          }))
        : []

    const userChanges: UserDraft[] =
      scope === 'user'
        ? data.permissions.map((permission) => ({
            userId: Number(selectedUserId),
            permissionKey: permission.key,
            effect: getUserEffect(permission.key),
          }))
        : []

    if (roleChanges.length === 0 && userChanges.length === 0) {
      setToast('No permissions are available to save.')
      return
    }

    setIsSaving(true)
    setToast(null)
    setError(null)

    try {
      const response = await fetch('/api/permissions', {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        cache: 'no-store',
        body: JSON.stringify({
          scope: 'batch',
          roleChanges,
          userChanges,
        }),
      })

      await readResponse(response)

      const refreshResponse = await fetch('/api/permissions', {
        method: 'GET',
        cache: 'no-store',
        headers: { Accept: 'application/json' },
      })

      const refreshedData = normalizeData(
        await readResponse<PermissionsResponse>(refreshResponse),
      )

      setData(refreshedData)
      setRoleDrafts([])
      setUserDrafts([])
      setToast('All permission settings saved successfully.')
    } catch (reason) {
      setToast(
        reason instanceof Error
          ? `Save failed: ${reason.message}. Your pending changes are still available.`
          : 'Could not save permissions. Your pending changes are still available.',
      )
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <AppShell active="Permissions">
      <div className="mx-auto max-w-[1120px] px-5 py-7 md:px-7">
        <div>
          <h1 className="text-[20px] font-medium tracking-[-.035em] text-[#102a55] md:text-[24px]">
            Workspace permissions
          </h1>

          <p className="mt-1 text-[11px] text-[#71809a]">
            Customize access for workspace roles or individual user accounts.
          </p>
        </div>

        {error ? (
          <div
            role="alert"
            className="mt-5 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {error}
          </div>
        ) : null}

        {!data && !error ? (
          <p className="mt-6 text-sm text-[#71809a]">
            Loading permissions...
          </p>
        ) : null}

        {data ? (
          <>
            <div className="mt-6 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => trySetScope('role')}
                className={`rounded-md px-4 py-2 text-xs font-semibold ${
                  scope === 'role'
                    ? 'bg-[#2868e8] text-white'
                    : 'border border-[#dfe7f1] bg-white text-[#3b4f70]'
                } disabled:cursor-not-allowed disabled:opacity-60`}
              >
                Role permissions
              </button>

              <button
                type="button"
                disabled={isSaving}
                onClick={() => trySetScope('user')}
                className={`rounded-md px-4 py-2 text-xs font-semibold ${
                  scope === 'user'
                    ? 'bg-[#2868e8] text-white'
                    : 'border border-[#dfe7f1] bg-white text-[#3b4f70]'
                } disabled:cursor-not-allowed disabled:opacity-60`}
              >
                Individual user permissions
              </button>
            </div>

            <div className="mt-4 rounded-xl border border-[#e5ebf3] bg-white p-4">
              {scope === 'role' ? (
                <div className="max-w-sm">
                  <label
                    htmlFor="role-select"
                    className="mb-1.5 block text-[11px] font-semibold text-[#3b4f70]"
                  >
                    Select workspace role
                  </label>

                  <select
                    id="role-select"
                    value={selectedRole}
                    disabled={isSaving}
                    onChange={(event) =>
                      trySetSelectedRole(event.target.value)
                    }
                    className="h-9 w-full rounded-md border border-[#dfe7f1] bg-white px-3 text-xs text-[#102a55] disabled:opacity-60"
                  >
                    {data.roles.filter((role) => role !== 'Admin').map((role) => (
                      <option key={role} value={role}>
                        {role}
                      </option>
                    ))}
                  </select>

                  <p className="mt-2 text-[10px] text-[#8290a5]">
                    Admin keeps full workspace control and cannot have
                    permissions reduced here.
                  </p>
                  <div className="mt-4 border-t border-[#edf1f6] pt-4">
                    <p className="mb-2 text-[11px] font-semibold text-[#3b4f70]">Create custom role</p>
                    <input value={newRoleName} onChange={(event) => setNewRoleName(event.target.value)} placeholder="Search or enter a role name (e.g. Product Owner)" list="role-catalog" maxLength={60} className="mb-2 h-9 w-full rounded-md border border-[#dfe7f1] px-3 text-xs" />
                    <datalist id="role-catalog">
                      {['Product Owner','Business Analyst','Software Engineer','Frontend Developer','Backend Developer','Full Stack Developer','Mobile Developer','DevOps Engineer','Cloud Architect','Data Analyst','Data Engineer','UX Designer','UI Designer','Scrum Master','Agile Coach','QA Analyst','Automation QA Engineer','Security Engineer','Support Engineer','Technical Lead','Engineering Manager','Delivery Manager','Program Manager','Business Operations Manager','Finance Analyst','Recruiter','HR Business Partner'].map((item) => <option key={item} value={item} />)}
                    </datalist>
                    <input value={newRoleDescription} onChange={(event) => setNewRoleDescription(event.target.value)} placeholder="Description (optional)" maxLength={240} className="mb-2 h-9 w-full rounded-md border border-[#dfe7f1] px-3 text-xs" />
                    <button type="button" onClick={() => void createCustomRole()} disabled={isCreatingRole || !newRoleName.trim()} className="rounded-md border border-[#2868e8] px-3 py-2 text-xs font-semibold text-[#2868e8] disabled:opacity-50">{isCreatingRole ? 'Creating...' : 'Create custom role'}</button>
                  </div>
                </div>
              ) : (
                <div className="max-w-xl">
                  <label
                    htmlFor="user-select"
                    className="mb-1.5 block text-[11px] font-semibold text-[#3b4f70]"
                  >
                    Select user account
                  </label>

                  <select
                    id="user-select"
                    value={selectedUserId}
                    disabled={isSaving}
                    onChange={(event) =>
                      trySetSelectedUserId(event.target.value)
                    }
                    className="h-9 w-full rounded-md border border-[#dfe7f1] bg-white px-3 text-xs text-[#102a55] disabled:opacity-60"
                  >
                    {data.users
                      .filter((item) => item.role !== 'Admin')
                      .map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.name} · {item.email} · {item.role}
                        </option>
                      ))}
                  </select>

                  {selectedUser ? (
                    <p className="mt-2 text-[10px] text-[#8290a5]">
                      Individual overrides take priority over{' '}
                      {selectedUser.role} role permissions.
                    </p>
                  ) : (
                    <p className="mt-2 text-[10px] text-[#8290a5]">
                      No non-admin user accounts are available.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#dce7f8] bg-[#f7faff] p-3">
              <div>
                <p className="text-xs font-semibold text-[#263b5b]">
                  {hasUnsavedChanges
                    ? 'Unsaved changes'
                    : 'Permission settings'}
                </p>

                <p className="mt-0.5 text-[10px] text-[#71809a]">
                  {hasUnsavedChanges
                    ? `${roleDrafts.length + userDrafts.length} permission change(s) pending`
                    : 'Only explicitly saved permissions are selected. Changes remain pending until saved.'}
                </p>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={isSaving || !hasUnsavedChanges}
                  onClick={cancelChanges}
                  className="rounded-md border border-[#dfe7f1] bg-white px-4 py-2 text-xs font-semibold text-[#3b4f70] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  Cancel
                </button>

                <button
                  type="button"
                  disabled={isSaving || (scope === 'user' && !selectedUserId)}
                  onClick={() => void saveChanges()}
                  className="rounded-md bg-[#2868e8] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1f57c7] disabled:cursor-wait disabled:opacity-60"
                >
                  {isSaving ? 'Saving...' : 'Save Permissions'}
                </button>
              </div>
            </div>

            <div className="mt-5 space-y-4">
              {grouped.map(([area, permissions]) => (
                <section
                  key={area}
                  className="overflow-hidden rounded-xl border border-[#e5ebf3] bg-white"
                >
                  <h2 className="border-b border-[#edf1f6] px-4 py-3 text-xs font-semibold text-[#102a55]">
                    {area}
                  </h2>

                  <div className="divide-y divide-[#f0f3f7]">
                    {permissions.map((permission) => {
                      const roleAllowed = getRoleAllowed(permission.key)
                      const userEffect = getUserEffect(permission.key)

                      return (
                        <div
                          key={permission.key}
                          className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div>
                            <p className="text-[11px] font-medium text-[#263b5b]">
                              {permission.label}
                            </p>

                            <p className="mt-0.5 text-[9px] text-[#91a0b5]">
                              {permission.key}
                            </p>
                          </div>

                          {scope === 'role' ? (
                            <label className="inline-flex cursor-pointer items-center gap-2 text-[10px] font-semibold text-[#526681]">
                              <input
                                type="checkbox"
                                checked={roleAllowed}
                                disabled={isSaving}
                                onChange={(event) =>
                                  updateRoleDraft(
                                    permission.key,
                                    event.currentTarget.checked,
                                  )
                                }
                                className="size-4 cursor-pointer accent-[#2868e8] disabled:cursor-wait"
                              />
                              Allowed
                            </label>
                          ) : (
                            <select
                              aria-label={`${permission.label} for selected user`}
                              value={userEffect}
                              disabled={!selectedUserId || isSaving}
                              onChange={(event) =>
                                updateUserDraft(
                                  permission.key,
                                  event.target.value as
                                    | 'allow'
                                    | 'deny'
                                    | 'inherit',
                                )
                              }
                              className="h-8 min-w-32 rounded-md border border-[#dfe7f1] bg-white px-2 text-[10px] text-[#3b4f70]"
                            >
                              <option value="inherit">Inherit role</option>
                              <option value="allow">Allow</option>
                              <option value="deny">Deny</option>
                            </select>
                          )}
                        </div>
                      )
                    })}
                  </div>
                </section>
              ))}
            </div>
          </>
        ) : null}
      </div>

      {toast ? (
        <Toast message={toast} onClose={() => setToast(null)} />
      ) : null}
    </AppShell>
  )
}
