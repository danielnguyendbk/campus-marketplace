import { Injectable } from '@nestjs/common';
import { PostgresService } from '../../../database/postgres.service';
import { AdminAuditLogRow } from '../admin-audit-logs.types';

const AUDIT_LOG_COLUMNS = `"id", "actor_type", "actor_id", "action", "target_type", "target_id", "details", "created_at"`;

@Injectable()
export class AdminAuditLogsRepository {
  constructor(private readonly postgresService: PostgresService) {}

  async listAuditLogs(params: {
    page: number;
    limit: number;
    targetType?: string;
    targetId?: string;
  }): Promise<{ items: AdminAuditLogRow[]; total: number }> {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (params.targetType) {
      values.push(params.targetType);
      conditions.push(`LOWER("target_type") = LOWER($${values.length})`);
    }

    if (params.targetId) {
      values.push(params.targetId);
      conditions.push(`"target_id" = $${values.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await this.postgresService.query<{ total: string }>(
      `SELECT COUNT(*)::text AS "total" FROM "audit_logs" ${whereClause};`,
      values,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    if (total === 0) {
      return { items: [], total: 0 };
    }

    const offset = (params.page - 1) * params.limit;
    const dataRes = await this.postgresService.query<AdminAuditLogRow>(
      `SELECT ${AUDIT_LOG_COLUMNS}
       FROM "audit_logs"
       ${whereClause}
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
      [...values, params.limit, offset],
    );

    return { items: dataRes.rows, total };
  }
}

