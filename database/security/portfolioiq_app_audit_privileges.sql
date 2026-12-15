-- Run once as neondb_owner after granting runtime table permissions.
-- The application runtime role only needs to read and append audit events.
REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_events FROM portfolioiq_app;
GRANT SELECT, INSERT ON TABLE public.audit_events TO portfolioiq_app;
