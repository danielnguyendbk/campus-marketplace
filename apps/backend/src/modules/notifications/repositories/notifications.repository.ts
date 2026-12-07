import { Injectable } from '@nestjs/common';
import { PostgresService } from '../../../database/postgres.service';
import { NotificationRow } from '../notifications.types';

const NOTIFICATION_COLUMNS = `"id", "recipient_id", "type", "title", "content", "reference_type", "reference_id", "is_read", "created_at"`;

@Injectable()
export class NotificationsRepository {
  constructor(private readonly postgresService: PostgresService) {}

  async listByRecipient(params: {
    recipientId: string;
    page: number;
    limit: number;
    isRead?: boolean;
  }): Promise<{ items: NotificationRow[]; total: number }> {
    const conditions: string[] = [`"recipient_id" = $1`];
    const values: unknown[] = [params.recipientId];

    if (typeof params.isRead === 'boolean') {
      values.push(params.isRead);
      conditions.push(`"is_read" = $${values.length}`);
    }

    const whereClause = `WHERE ${conditions.join(' AND ')}`;
    const countRes = await this.postgresService.query<{ total: string }>(
      `SELECT COUNT(*)::text AS "total" FROM "notifications" ${whereClause};`,
      values,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    if (total === 0) {
      return { items: [], total: 0 };
    }

    const offset = (params.page - 1) * params.limit;
    const dataRes = await this.postgresService.query<NotificationRow>(
      `SELECT ${NOTIFICATION_COLUMNS}
       FROM "notifications"
       ${whereClause}
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
      [...values, params.limit, offset],
    );

    return { items: dataRes.rows, total };
  }

  async findById(notificationId: string): Promise<NotificationRow | null> {
    const res = await this.postgresService.query<NotificationRow>(
      `SELECT ${NOTIFICATION_COLUMNS}
       FROM "notifications"
       WHERE "id" = $1
       LIMIT 1;`,
      [notificationId],
    );
    return res.rows[0] ?? null;
  }

  async markAsRead(
    notificationId: string,
    recipientId: string,
  ): Promise<NotificationRow | null> {
    const res = await this.postgresService.query<NotificationRow>(
      `UPDATE "notifications"
       SET "is_read" = true
       WHERE "id" = $1 AND "recipient_id" = $2
       RETURNING ${NOTIFICATION_COLUMNS};`,
      [notificationId, recipientId],
    );
    return res.rows[0] ?? null;
  }
}

