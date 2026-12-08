import type { UserRole } from '@/lib/auth'

export const PERMISSION_CATALOG = [
  { key: 'dashboard.view', label: 'View dashboard', area: 'Dashboard' },
  { key: 'projects.view', label: 'View projects', area: 'Projects' },
  { key: 'projects.manage', label: 'Create and manage projects', area: 'Projects' },
  { key: 'people.view', label: 'View employee profiles', area: 'People' },
  { key: 'people.manage', label: 'Create and manage employee profiles', area: 'People' },
  { key: 'allocations.view', label: 'View allocations and capacity plans', area: 'Capacity' },
  { key: 'allocations.manage', label: 'Create and change allocations', area: 'Capacity' },
  { key: 'capacity.view', label: 'View capacity and overload alerts', area: 'Capacity' },
  { key: 'capacity.manage', label: 'Manage capacity alerts and overload rules', area: 'Capacity' },
  { key: 'leave.view', label: 'View leave records', area: 'Leave' },
  { key: 'leave.request', label: 'Request and manage own leave', area: 'Leave' },
  { key: 'leave.approve', label: 'Approve or reject leave', area: 'Leave' },
  { key: 'time_entries.view', label: 'View time entries', area: 'Time tracking' },
  { key: 'time_entries.manage', label: 'Create and edit time entries', area: 'Time tracking' },
  { key: 'time_entries.approve', label: 'Approve time entries', area: 'Time tracking' },
  { key: 'requests.view', label: 'View demand requests', area: 'Demand' },
  { key: 'requests.create', label: 'Create demand requests', area: 'Demand' },
  { key: 'requests.approve', label: 'Approve or reject business-stage requests', area: 'Demand' },
  { key: 'requests.review', label: 'Review and prioritize demand requests', area: 'Demand' },
  { key: 'scenarios.view', label: 'View what-if scenarios', area: 'Planning' },
  { key: 'scenarios.manage', label: 'Create and manage what-if scenarios', area: 'Planning' },
  { key: 'team_recommendations.view', label: 'View team recommendations', area: 'Planning' },
  { key: 'team_recommendations.assign', label: 'Assign recommended team members', area: 'Planning' },
  { key: 'reports.view', label: 'View reports', area: 'Reports' },
  { key: 'reports.create', label: 'Generate and export reports', area: 'Reports' },
  { key: 'budget.view', label: 'View project budgets and actuals', area: 'Finance' },
  { key: 'budget.manage', label: 'Manage budgets and budget changes', area: 'Finance' },
  { key: 'holidays.manage', label: 'Manage workspace holidays', area: 'Workspace' },
  { key: 'users.view', label: 'View users and roles', area: 'Administration' },
  { key: 'users.manage', label: 'Invite and manage user accounts', area: 'Administration' },
  { key: 'users.roles.manage', label: 'Assign and change workspace roles', area: 'Administration' },
  { key: 'audit.view', label: 'View audit log', area: 'Administration' },
  { key: 'workspace.manage', label: 'Manage workspace settings', area: 'Administration' },
] as const

export type PermissionKey = (typeof PERMISSION_CATALOG)[number]['key']

const all = PERMISSION_CATALOG.map((permission) => permission.key) as PermissionKey[]
const defaults: Record<UserRole, readonly PermissionKey[]> = {
  Admin: all,
  'Portfolio Manager': [
    'dashboard.view', 'projects.view', 'projects.manage', 'people.view', 'people.manage',
    'allocations.view', 'allocations.manage', 'capacity.view', 'capacity.manage', 'leave.view', 'leave.approve',
    'time_entries.view', 'time_entries.approve', 'requests.view', 'requests.approve', 'requests.review',
    'scenarios.view', 'scenarios.manage', 'team_recommendations.view', 'team_recommendations.assign',
    'reports.view', 'reports.create', 'budget.view', 'budget.manage',
  ],
  'Project Manager': [
    'dashboard.view', 'projects.view', 'projects.manage', 'people.view', 'allocations.view', 'allocations.manage',
    'capacity.view', 'capacity.manage', 'leave.view', 'leave.approve', 'time_entries.view', 'time_entries.approve',
    'requests.view', 'requests.create', 'requests.approve', 'scenarios.view', 'scenarios.manage',
    'team_recommendations.view', 'team_recommendations.assign', 'reports.view', 'reports.create',
    'budget.view',
  ],
  'Team Member': [
    'dashboard.view',
    'leave.view', 'leave.request',
    'time_entries.view', 'time_entries.manage',
  ],
  'HR & Operations Manager': [
    'dashboard.view', 'people.view', 'people.manage', 'leave.view', 'leave.approve',
    'time_entries.view', 'time_entries.approve', 'reports.view', 'reports.create', 'holidays.manage', 'users.view',
  ],
  'Finance Manager': [
    'dashboard.view', 'projects.view', 'budget.view', 'budget.manage', 'reports.view', 'reports.create',
    'requests.view', 'requests.approve', 'requests.review',
  ],
  'QA Engineer': [
    'dashboard.view', 'projects.view', 'people.view', 'allocations.view', 'leave.view', 'leave.request',
    'time_entries.view', 'time_entries.manage', 'reports.view',
  ],
}

export function defaultRolePermissions(role: UserRole): readonly PermissionKey[] {
  return defaults[role] ?? []
}

export function permissionForPage(pathname: string): PermissionKey | null {
  const path = pathname.split('?')[0].replace(/\/+$/, '') || '/'
  if (path === '/permissions') return null // Admin-only management surface
  if (path.startsWith('/dashboard')) return 'dashboard.view'
  if (path === '/projects/cost') return 'budget.view'
  if (path === '/projects/weekly-status') return 'reports.view'
  if (path === '/projects/team-allocation') return 'allocations.view'
  if (path === '/projects/delivery-risk') return 'capacity.view'
  if (path.startsWith('/projects')) return 'projects.view'
  if (path.startsWith('/people')) return 'people.view'
  if (path.startsWith('/planner')) return 'allocations.view'
  if (path.startsWith('/availability')) return 'capacity.view'
  if (path.startsWith('/capacity') || path.startsWith('/overload-rules')) return 'capacity.view'
  if (path.startsWith('/leave')) return 'leave.view'
  if (path.startsWith('/team-recommendation')) return 'team_recommendations.view'
  if (path.startsWith('/scenarios')) return 'scenarios.view'
  if (path.startsWith('/requests')) return 'requests.view'
  if (path.startsWith('/prioritisation')) return 'requests.review'
  if (path.startsWith('/time-entries')) return 'time_entries.view'
  if (path.startsWith('/reports')) return 'reports.view'
  if (path.startsWith('/users')) return 'users.view'
  if (path.startsWith('/audit')) return 'audit.view'
  if (path.startsWith('/workspace') || path.startsWith('/imports')) return 'workspace.manage'
  return null
}