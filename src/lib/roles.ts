export const WORKSPACE_ROLES = [
  'Admin',
  'Portfolio Manager',
  'Project Manager',
  'Team Member',
  'HR & Operations Manager',
  'Finance Manager',
  'QA Engineer',
] as const

export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number] | (string & {})

// These roles represent staff members with their own capacity, time and leave records.
// Their employee profile is required; managerial workspace roles remain account-only.
export const EMPLOYEE_PROFILE_REQUIRED_ROLES: readonly WorkspaceRole[] = [
  'Team Member',
  'HR & Operations Manager',
  'Finance Manager',
  'QA Engineer',
]

export function requiresEmployeeProfile(role: WorkspaceRole): boolean {
  return EMPLOYEE_PROFILE_REQUIRED_ROLES.includes(role)
}

export function isWorkspaceRole(value: unknown): value is WorkspaceRole {
  return typeof value === 'string' && value.trim().length >= 2 && value.trim().length <= 60 && /^[\p{L}\p{N}][\p{L}\p{N} &'().-]*$/u.test(value)
}
