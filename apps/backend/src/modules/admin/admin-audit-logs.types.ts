export type AuditActorType = 'USER' | 'SYSTEM';

export interface AdminAuditLogDto {
  id: string;
  actorType: AuditActorType;
  actorId?: string;
  action: string;
  targetType: string;
  targetId: string;
  details?: Record<string, unknown>;
  createdAt: string;
}

export interface AdminAuditLogRow {
  id: string;
  actor_type: AuditActorType;
  actor_id: string | null;
  action: string;
  target_type: string;
  target_id: string;
  details: Record<string, unknown> | string | null;
  created_at: Date | string;
}

