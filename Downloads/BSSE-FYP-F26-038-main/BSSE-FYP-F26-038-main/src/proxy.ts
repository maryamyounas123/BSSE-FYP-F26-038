
import { NextRequest, NextResponse } from 'next/server'
import { SESSION_COOKIE, verifySessionToken } from '@/lib/session-token'
import { getAuthUser } from '@/lib/auth'
import { hasPermission } from '@/lib/permissions'
import { permissionForPage } from '@/lib/permission-catalog'
import { canAccessPage } from '@/lib/role-access'

const publicPaths = new Set([
  '/',
  '/login',
  '/onboarding',
  '/forgot-password',
  '/reset-password',
  '/accept-invite',
  '/api/auth/login',
  '/api/auth/logout',
  '/api/auth/signup',
  '/api/auth/session',
  '/api/auth/me',
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/api/auth/accept-invite',
  '/api/health',
  '/api/onboarding/options',
  // Workspace-branded login: resolves slug before the user authenticates.
  '/api/workspace/resolve',
])

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl

  if (publicPaths.has(pathname)) {
    return NextResponse.next()
  }

  const token = request.cookies.get(SESSION_COOKIE)?.value
  const session = token ? await verifySessionToken(token) : null

  if (!session) {
    if (pathname.startsWith('/api/')) {
      return NextResponse.json(
        { message: 'Authentication required' },
        { status: 401 },
      )
    }
    return NextResponse.redirect(new URL('/login', request.url))
  }

  // APIs perform their own database-backed authorization in each route.
  if (pathname.startsWith('/api/')) return NextResponse.next()

  // A valid signed token alone is not enough: the database session must still
  // exist and the account must still be active. This also makes direct page
  // navigation obey the current database role and permission overrides.
  const user = await getAuthUser(request)
  if (!user) return NextResponse.redirect(new URL('/login', request.url))

  if (pathname === '/permissions') {
    return user.role === 'Admin'
      ? NextResponse.next()
      : NextResponse.redirect(new URL('/403', request.url))
  }

  const requiredPermission = permissionForPage(pathname)
  const allowed = requiredPermission
    ? await hasPermission(user, requiredPermission)
    : canAccessPage(user.role, pathname)

  if (!allowed) return NextResponse.redirect(new URL('/403', request.url))
  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|.*\\..*).*)'],
}
