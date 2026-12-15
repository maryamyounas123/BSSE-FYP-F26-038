import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { GET as getAllocations } from '../../../allocations/route'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
type RouteContext = { params: Promise<{ id: string }> }

export async function GET(request: NextRequest, { params }: RouteContext) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'allocations.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  const { id } = await params
  const projectId = Number(id)
  if (!Number.isSafeInteger(projectId) || projectId <= 0) {
    return NextResponse.json({ success: false, message: 'Invalid project ID' }, { status: 400 })
  }

  const url = new URL(request.url)
  url.searchParams.set('project_id', String(projectId))
  return getAllocations(new NextRequest(url, { headers: request.headers, method: 'GET' }))

  })
}
