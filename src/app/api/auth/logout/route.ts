import { NextRequest, NextResponse } from 'next/server'
import { hasSameOrigin, revokeSession, SESSION_COOKIE } from '@/lib/auth'

export async function POST(request: NextRequest) {
  if (!hasSameOrigin(request)) {
    return NextResponse.json({ message: 'Invalid request origin' }, { status: 403 })
  }
  try {
    await revokeSession(request)
    const response = NextResponse.json({ success: true })
    response.cookies.set(SESSION_COOKIE, '', {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
    })
    return response
  } catch (error) {
    console.error('Authentication logout error:', error)
    return NextResponse.json({ message: 'Unable to sign out' }, { status: 500 })
  }
}
