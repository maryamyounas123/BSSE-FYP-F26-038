-- /api/team-recommendations/assign inserts notifications of type 'project_assignment' with related_project_id
-- and no leave id, and /api/notifications selects related_project_id. The original table allowed only leave
-- types, required related_leave_id and had no related_project_id column.
BEGIN;
ALTER TABLE public.notifications ADD COLUMN IF NOT EXISTS related_project_id INTEGER REFERENCES public.projects(id) ON DELETE CASCADE;
ALTER TABLE public.notifications ALTER COLUMN related_leave_id DROP NOT NULL;
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_type_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_type_check
  CHECK (type IN ('leave_requested', 'leave_approved', 'leave_rejected', 'project_assignment'));
ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_one_target_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_one_target_check
  CHECK (related_leave_id IS NOT NULL OR related_project_id IS NOT NULL);

-- The tenant RLS policy from 202611220003 required a matching leave row, which rejects project notifications.
DROP POLICY IF EXISTS tenant_scope_current ON public.notifications;
CREATE POLICY tenant_scope_current ON public.notifications
  USING (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = notifications.recipient_id AND u.tenant_id = notifications.tenant_id)
    AND (notifications.related_leave_id IS NULL OR EXISTS (SELECT 1 FROM leaves l WHERE l.id = notifications.related_leave_id AND l.tenant_id = notifications.tenant_id))
    AND (notifications.related_project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id = notifications.related_project_id AND p.tenant_id = notifications.tenant_id))
  )
  WITH CHECK (
    tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::integer
    AND EXISTS (SELECT 1 FROM users u WHERE u.id = notifications.recipient_id AND u.tenant_id = notifications.tenant_id)
    AND (notifications.related_leave_id IS NULL OR EXISTS (SELECT 1 FROM leaves l WHERE l.id = notifications.related_leave_id AND l.tenant_id = notifications.tenant_id))
    AND (notifications.related_project_id IS NULL OR EXISTS (SELECT 1 FROM projects p WHERE p.id = notifications.related_project_id AND p.tenant_id = notifications.tenant_id))
  );
COMMIT;
