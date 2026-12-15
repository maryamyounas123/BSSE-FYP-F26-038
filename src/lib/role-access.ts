import type { UserRole } from '@/lib/auth'
import { defaultRolePermissions, permissionForPage } from '@/lib/permission-catalog'

/** Default page policy. Runtime tenant/user overrides are applied by AppShell and API guards. */
export function canAccessPage(role: UserRole, pathname: string): boolean {
  const path = pathname.split('?')[0].replace(/\/+$/, '') || '/'
  if (path === '/403' || path === '/account/security') return true
  if (path === '/permissions') return role === 'Admin'
  const permission = permissionForPage(path)
  if (!permission) return false
  return defaultRolePermissions(role).includes(permission)
}

export function canDecidePortfolioRequest(role: UserRole): boolean {
  return defaultRolePermissions(role).includes('requests.review')
}
