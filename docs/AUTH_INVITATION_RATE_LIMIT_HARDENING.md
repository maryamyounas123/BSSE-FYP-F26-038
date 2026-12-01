# Authentication follow-up: invitation and password-reset hardening

## Changes in this batch

- Password reset submissions are rate-limited to 10 attempts per client IP per 15 minutes.
- Invitation preview lookups are rate-limited to 30 requests per client IP per 15 minutes.
- Invitation acceptance submissions are rate-limited to 10 attempts per client IP per 15 minutes.
- A workspace account can create at most 20 invitations per hour per user. The limit is tenant/user scoped.
- A successful password reset revokes all active sessions (existing behavior) and now also clears the browser's session cookie in the response.
- Existing generic forgot-password response, hashed one-time reset tokens, hashed one-time invite tokens, and transactional invitation acceptance are preserved.

## Database

No new migration is required. This uses the existing `auth_rate_limits`, `password_reset_tokens`, `auth_sessions`, and `tenant_invites` tables.

## Verification status

- Source changes reviewed against the existing auth/rate-limit helpers.
- ZIP archive integrity checked after packaging.
- Typecheck/build and functional flows remain to be run in the user's Windows project environment.

## Request behavior when the rate-limit store is unavailable

The affected endpoints fail closed with HTTP 503 rather than processing an unmetered request or leaking a database exception.
