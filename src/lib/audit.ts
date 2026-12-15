import type { PoolClient } from 'pg'

type AuditQueryable = Pick<PoolClient, 'query'>

export type AuditEventInput = {
  tenantId: number
  actorId: number | null
  action: string
  entityType: string
  entityId?: string | number | null
  metadata?: Record<string, unknown>
}

/** Append one audit event using the caller's queryable (prefer the same transaction client). */
export async function writeAuditEvent(queryable: AuditQueryable, event: AuditEventInput): Promise<void> {
  await queryable.query(
    `INSERT INTO audit_events
      (tenant_id, actor_id, action, entity_type, entity_id, metadata)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
    [
      event.tenantId,
      event.actorId,
      event.action,
      event.entityType,
      event.entityId == null ? null : String(event.entityId),
      JSON.stringify(event.metadata ?? {}),
    ],
  )
}
