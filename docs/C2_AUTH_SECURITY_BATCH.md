# PortfolioIQ C2 / Authentication hardening batch

## Included changes

- Custom roles without a built-in default permission map now safely start with no default permissions. Explicit tenant role permissions remain authoritative.
- Login sessions now expire after 8 hours when Remember me is off and 30 days when it is on. The JWT and `auth_sessions.expires_at` use the same duration.
- Added `/account/security` so any signed-in user can change their own password.
- Added `POST /api/auth/change-password`: verifies the current password, enforces a 12-character minimum, updates the password hash, revokes all active sessions for that user, records an audit event, and clears the current session cookie.
- Removed the duplicate password-setting "Create account" UI from Users & Roles. New accounts must be invited; the invitee sets their own password through the one-time invitation acceptance flow.
- Disabled direct `POST /api/users` account creation with HTTP 410 and a clear instruction to use invitations.

## Database

No new SQL migration is required for this batch. It uses existing `users`, `auth_sessions`, and `audit_events` tables.

## Verification

- ZIP structure and archive integrity checked.
- TypeScript/build could not be verified in this packaging environment because dependencies are not installed (`node_modules` is absent). Run the project's normal `npm install`/build in the Windows project environment before treating this batch as build-verified.
- Functional checks still required: normal login expiry, Remember me expiry, successful/failed password change, all-device logout after password change, invite acceptance, and custom-role page/API access.
