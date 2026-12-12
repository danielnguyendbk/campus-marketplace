import { Injectable } from '@nestjs/common';
import { PoolClient, QueryResultRow } from 'pg';
import { PostgresService } from '../../../database/postgres.service';
import { VerificationStatus } from '../../auth/auth.types';
import { AdminUserRow } from '../admin-users.types';

@Injectable()
export class AdminUsersRepository {
  constructor(private readonly postgresService: PostgresService) {}

  private runQuery<T extends QueryResultRow>(
    sql: string,
    values: unknown[],
    client?: PoolClient,
  ) {
    return client
      ? client.query<T>(sql, values)
      : this.postgresService.query<T>(sql, values);
  }

  async listUsers(params: {
    page: number;
    limit: number;
    status?: VerificationStatus;
  }): Promise<{ items: AdminUserRow[]; total: number }> {
    const conditions: string[] = [`"deleted_at" IS NULL`];
    const values: unknown[] = [];

    if (params.status) {
      values.push(params.status);
      conditions.push(`"verification_status" = $${values.length}`);
    }

    const where = conditions.join(' AND ');
    const countRes = await this.postgresService.query<{ total: string }>(
      `SELECT COUNT(*)::text AS "total" FROM "users" WHERE ${where};`,
      values,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const offset = (params.page - 1) * params.limit;
    const dataRes = await this.postgresService.query<AdminUserRow>(
      `SELECT "id", "school_email", "display_name", "role", "verification_status", "reputation_score", "no_response_count"
       FROM "users"
       WHERE ${where}
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
      [...values, params.limit, offset],
    );

    return { items: dataRes.rows, total };
  }

  async findUserById(userId: string, client?: PoolClient): Promise<AdminUserRow | null> {
    const res = await this.runQuery<AdminUserRow>(
      `SELECT "id", "school_email", "display_name", "role", "verification_status", "reputation_score", "no_response_count"
       FROM "users"
       WHERE "id" = $1 AND "deleted_at" IS NULL
       LIMIT 1;`,
      [userId],
      client,
    );
    return res.rows[0] ?? null;
  }

  async updateUserStatus(
    userId: string,
    status: VerificationStatus,
    client?: PoolClient,
  ): Promise<AdminUserRow | null> {
    const res = await this.runQuery<AdminUserRow>(
      `UPDATE "users"
       SET "verification_status" = $1, "updated_at" = clock_timestamp()
       WHERE "id" = $2 AND "deleted_at" IS NULL
       RETURNING "id", "school_email", "display_name", "role", "verification_status", "reputation_score", "no_response_count";`,
      [status, userId],
      client,
    );
    return res.rows[0] ?? null;
  }

  async insertAuditLog(
    params: {
      actorId: string;
      action: string;
      targetId: string;
      details: Record<string, unknown>;
    },
    client?: PoolClient,
  ): Promise<void> {
    await this.runQuery(
      `INSERT INTO "audit_logs" ("actor_type", "actor_id", "action", "target_type", "target_id", "details")
       VALUES ('USER', $1, $2, 'USER', $3, $4);`,
      [params.actorId, params.action, params.targetId, JSON.stringify(params.details)],
      client,
    );
  }

  async insertNotification(
    params: {
      recipientId: string;
      type: string;
      title: string;
      content: string;
      referenceId: string;
    },
    client?: PoolClient,
  ): Promise<{
    id: string;
    recipient_id: string;
    type: string;
    title: string;
    content: string;
    reference_id: string | null;
    is_read: boolean;
    created_at: Date | string;
  }> {
    const res = await this.runQuery<{
      id: string;
      recipient_id: string;
      type: string;
      title: string;
      content: string;
      reference_id: string | null;
      is_read: boolean;
      created_at: Date | string;
    }>(
      `INSERT INTO "notifications" ("recipient_id", "type", "title", "content", "reference_type", "reference_id")
       VALUES ($1, $2, $3, $4, 'USER', $5)
       RETURNING "id", "recipient_id", "type", "title", "content", "reference_id", "is_read", "created_at";`,
      [params.recipientId, params.type, params.title, params.content, params.referenceId],
      client,
    );
    return res.rows[0];
  }
}

