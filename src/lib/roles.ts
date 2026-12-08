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

export function isWorkspaceRole(role: unknown): role is WorkspaceRole {
  return typeof role === 'string' && (WORKSPACE_ROLES as readonly string[]).includes(role)
}
