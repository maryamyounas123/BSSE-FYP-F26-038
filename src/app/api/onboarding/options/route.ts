
import { NextResponse } from 'next/server'
import { onboardingOptions } from '@/lib/onboarding-options'

// Public: the "Create workspace" screen needs these lists before the user is signed in.
export async function GET() {
  return NextResponse.json(
    { success: true, options: onboardingOptions },
    { headers: { 'Cache-Control': 'no-store' } },
  )
}
