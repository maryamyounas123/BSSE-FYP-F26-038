
import { withRequestTenant } from '@/lib/auth'
import { unstable_rethrow } from 'next/navigation'
import { NextRequest, NextResponse } from 'next/server'
import { getAuthUser } from '@/lib/auth'
import { authorizeApiRequest } from '@/lib/api-permission-guard'

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request)
    if (apiAuthorizationError) return apiAuthorizationError

    try {
      const user = await getAuthUser(request)

      if (!user) {
        return NextResponse.json(
          { message: 'Authentication required' },
          { status: 401, headers: { 'Cache-Control': 'no-store' } },
        )
      }

      return NextResponse.json(
        {
          success: true,
          user: {
            userId: user.id,
            tenantId: user.tenantId,
            role: user.role,
            name: user.name,
            email: user.email,
            tenantName: user.tenantName,
            tenantSlug: user.tenantSlug,
            employeeId: user.employeeId,
          },
        },
        { headers: { 'Cache-Control': 'no-store' } },
      )
    } catch (error) {
      unstable_rethrow(error)
      console.error('Authentication me error:', error)

      return NextResponse.json(
        { message: 'Unable to load session' },
        { status: 500, headers: { 'Cache-Control': 'no-store' } },
      )
    }
  })
}
