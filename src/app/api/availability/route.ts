import { withRequestTenant } from '@/lib/auth'
import { NextRequest, NextResponse } from 'next/server'
import { GET as getCapacityForecast } from '../capacity/route'

import { authorizeApiRequest } from '@/lib/api-permission-guard'
function currentMonday(): string {
  const now = new Date()
  const day = now.getUTCDay()
  now.setUTCDate(now.getUTCDate() - ((day + 6) % 7))
  return now.toISOString().slice(0, 10)
}

export async function GET(request: NextRequest) {
  return withRequestTenant(request, async () => {
    const apiAuthorizationError = await authorizeApiRequest(request, 'capacity.view');
    if (apiAuthorizationError) return apiAuthorizationError;

  const url = new URL(request.url)
  const weeks = url.searchParams.get('weeks') ?? '12'
  const startDate = url.searchParams.get('from') ?? currentMonday()
  const team = url.searchParams.get('team')?.trim() ?? ''

  const forecastUrl = new URL('/api/capacity', url.origin)
  forecastUrl.searchParams.set('start_date', startDate)
  forecastUrl.searchParams.set('weeks', weeks)
  const response = await getCapacityForecast(new NextRequest(forecastUrl, { headers: request.headers, method: 'GET' }))
  if (!response.ok || !team) return response

  const body = await response.json() as { forecast?: Array<{ department?: string }> }
  return NextResponse.json({
    ...body,
    forecast: (body.forecast ?? []).filter((item) => item.department?.toLowerCase() === team.toLowerCase()),
  })

  })
}
