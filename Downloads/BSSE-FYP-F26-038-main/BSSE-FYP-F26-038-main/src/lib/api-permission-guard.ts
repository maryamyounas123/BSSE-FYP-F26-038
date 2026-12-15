import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser, hasSameOrigin } from '@/lib/auth'
import { hasPermission, type PermissionKey } from '@/lib/permissions'

/** Authenticate each API request, establish its tenant DB context, and enforce origin + permission checks. */
export async function authorizeApiRequest(
  request: NextRequest,
  permission?: PermissionKey,
): Promise<NextResponse | null> {
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase()) && !hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }

  const user = await getAuthUser(request)
  if (!user) return NextResponse.json({ message: 'Authentication required' }, { status: 401 })
  if (permission && !(await hasPermission(user, permission))) {
    return NextResponse.json({ message: 'You do not have permission to perform this action' }, { status: 403 })
  }
  return null
}
