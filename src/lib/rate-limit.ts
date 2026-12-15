import type { NextRequest } from 'next/server'
import { pool } from '@/lib/db'

export function clientIp(request: NextRequest): string {
  const forwarded = request.headers.get('x-forwarded-for')
  if (forwarded) return forwarded.split(',')[0].trim()
  return request.headers.get('x-real-ip') ?? 'unknown'
}

/** Counts one attempt for `key`. Returns true when the limit is exceeded. */
export async function isRateLimited(
  key: string,
  maxAttempts: number,
  windowMs: number,
): Promise<boolean> {
  const windowSeconds = windowMs / 1000
  const result = await pool.query(
    `INSERT INTO auth_rate_limits (key, attempts, window_start)
     VALUES ($1, 1, NOW())
     ON CONFLICT (key) DO UPDATE SET
       attempts = CASE
         WHEN auth_rate_limits.window_start < NOW() - make_interval(secs => $2::double precision)
         THEN 1 ELSE auth_rate_limits.attempts + 1 END,
       window_start = CASE
         WHEN auth_rate_limits.window_start < NOW() - make_interval(secs => $2::double precision)
         THEN NOW() ELSE auth_rate_limits.window_start END
     RETURNING attempts`,
    [key, windowSeconds],
  )
  return Number(result.rows[0].attempts) > maxAttempts
}

export async function resetRateLimit(key: string): Promise<void> {
  await pool.query('DELETE FROM auth_rate_limits WHERE key = $1', [key])
}