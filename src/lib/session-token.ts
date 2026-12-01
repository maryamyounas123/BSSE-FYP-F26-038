import { errors, jwtVerify, SignJWT, type JWTPayload } from 'jose'
import { isWorkspaceRole, type WorkspaceRole } from '@/lib/roles'

export const SESSION_COOKIE = 'session'
export const SESSION_DURATION_MS = 8 * 60 * 60 * 1000
export const REMEMBER_SESSION_DURATION_MS = 30 * 24 * 60 * 60 * 1000

export type SessionRole = WorkspaceRole

export type SessionClaims = {
  userId: number
  tenantId: number
  role: SessionRole
  name: string
}

function getSigningKey(): Uint8Array {
  const secret = process.env.JWT_SECRET
  if (!secret || new TextEncoder().encode(secret).byteLength < 32) {
    throw new Error('JWT_SECRET must be configured with at least 32 bytes')
  }
  return new TextEncoder().encode(secret)
}

export async function createSessionToken(claims: SessionClaims, durationMs = SESSION_DURATION_MS): Promise<string> {
  return new SignJWT({
    userId: claims.userId,
    tenantId: claims.tenantId,
    role: claims.role,
    name: claims.name,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${Math.floor(durationMs / 1000)}s`)
    .sign(getSigningKey())
}

export async function verifySessionToken(token: string): Promise<SessionClaims | null> {
  if (token.length > 4096) return null

  let payload: JWTPayload
  try {
    const verified = await jwtVerify(token, getSigningKey(), { algorithms: ['HS256'] })
    payload = verified.payload
  } catch (error) {
    if (error instanceof errors.JOSEError) return null
    throw error
  }

  const { userId, tenantId, role, name } = payload
  if (
    typeof userId !== 'number' ||
    !Number.isInteger(userId) ||
    typeof tenantId !== 'number' ||
    !Number.isInteger(tenantId) ||
    !isWorkspaceRole(role) ||
    typeof name !== 'string'
  ) {
    return null
  }

  return { userId, tenantId, role, name }
}
