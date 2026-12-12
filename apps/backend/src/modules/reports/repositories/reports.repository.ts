import { Injectable } from '@nestjs/common';
import { PoolClient, QueryResultRow } from 'pg';
import { PostgresService } from '../../../database/postgres.service';
import {
  InteractionEligibilityRow,
  PostForReportRow,
  ReportReasonCode,
  ReportRow,
  ReportStatus,
} from '../reports.types';

export const DEFAULT_RESPONSE_DEADLINE_HOURS = 48;
export const REPORT_RESPONSE_DEADLINE_CONFIG_KEY =
  'report_response_deadline_hours';
export const MIN_DEADLINE_HOURS = 1;
export const MAX_DEADLINE_HOURS = 168;

const REPORT_SELECT_COLUMNS = `
  "id",
  "buyer_id",
  "seller_id",
  "post_id",
  "reason_code",
  "description",
  "status",
  "response_deadline_at",
  "seller_response",
  "seller_evidence_keys",
  "seller_responded_at",
  "resolved_by",
  "resolution_note",
  "is_early_reviewed",
  "reputation_event_id",
  "created_at",
  "resolved_at"
`;

@Injectable()
export class ReportsRepository {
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

  /**
   * Fetches the target post with non-deleted post and owner checks.
   */
  async findPostForReport(
    postId: string,
    client?: PoolClient,
  ): Promise<PostForReportRow | null> {
    const res = await this.runQuery<PostForReportRow>(
      `SELECT
         p."id",
         p."owner_id",
         p."post_type",
         p."title",
         p."status"
       FROM "posts" p
       INNER JOIN "users" u ON u."id" = p."owner_id"
       WHERE p."id" = $1
         AND p."deleted_at" IS NULL
         AND u."deleted_at" IS NULL
       LIMIT 1;`,
      [postId],
      client,
    );
    return res.rows[0] ?? null;
  }

  /**
   * Checks whether the buyer has had at least one valid chat message OR a
   * server-recorded phone reveal event for this SELL post and seller.
   */
  async checkInteractionEligibility(
    buyerId: string,
    sellerId: string,
    postId: string,
    client?: PoolClient,
  ): Promise<InteractionEligibilityRow> {
    const [memberLowId, memberHighId] =
      buyerId < sellerId ? [buyerId, sellerId] : [sellerId, buyerId];

    const res = await this.runQuery<InteractionEligibilityRow>(
      `SELECT
         EXISTS (
           SELECT 1
           FROM "conversations" c
           WHERE c."post_id" = $1
             AND c."member_low_id" = $2
             AND c."member_high_id" = $3
             AND (
               c."last_message_at" IS NOT NULL
               OR EXISTS (
                 SELECT 1 FROM "messages" m WHERE m."conversation_id" = c."id"
               )
             )
         ) AS "has_valid_chat",
         EXISTS (
           SELECT 1
           FROM "phone_reveal_events" pre
           WHERE pre."viewer_id" = $4
             AND pre."post_id" = $1
             AND pre."seller_id" = $5
         ) AS "has_phone_reveal";`,
      [postId, memberLowId, memberHighId, buyerId, sellerId],
      client,
    );

    const row = res.rows[0];
    return {
      has_valid_chat: Boolean(row?.has_valid_chat),
      has_phone_reveal: Boolean(row?.has_phone_reveal),
    };
  }

  /**
   * Checks whether an active report already exists for `(buyer_id, post_id)`.
   */
  async hasActiveReportForBuyerAndPost(
    buyerId: string,
    postId: string,
    client?: PoolClient,
  ): Promise<boolean> {
    const res = await this.runQuery<{ exists: boolean }>(
      `SELECT EXISTS (
         SELECT 1
         FROM "reports"
         WHERE "buyer_id" = $1
           AND "post_id" = $2
           AND "status" IN ('SUBMITTED', 'WAITING_SELLER_RESPONSE', 'UNDER_REVIEW')
       ) AS "exists";`,
      [buyerId, postId],
      client,
    );
    return Boolean(res.rows[0]?.exists);
  }

  /**
   * Reads `report_response_deadline_hours` from `system_configs` (1..168h),
   * falling back safely to 48 hours when absent, malformed, or unavailable.
   * Executes outside an active transaction so query errors never abort tx.
   */
  async getResponseDeadlineHours(): Promise<number> {
    try {
      const res = await this.postgresService.query<{ config_value: string }>(
        `SELECT "config_value"
         FROM "system_configs"
         WHERE "config_key" = $1
         LIMIT 1;`,
        [REPORT_RESPONSE_DEADLINE_CONFIG_KEY],
      );

      const raw = res.rows[0]?.config_value?.trim();
      if (!raw || !/^\d+$/.test(raw)) {
        return DEFAULT_RESPONSE_DEADLINE_HOURS;
      }

      const parsed = Number.parseInt(raw, 10);
      if (
        !Number.isInteger(parsed) ||
        parsed < MIN_DEADLINE_HOURS ||
        parsed > MAX_DEADLINE_HOURS
      ) {
        return DEFAULT_RESPONSE_DEADLINE_HOURS;
      }

      return parsed;
    } catch {
      return DEFAULT_RESPONSE_DEADLINE_HOURS;
    }
  }

  async insertReport(
    params: {
      buyerId: string;
      sellerId: string;
      postId: string;
      reasonCode: ReportReasonCode;
      description: string;
      status: ReportStatus;
      deadlineHours: number;
    },
    client: PoolClient,
  ): Promise<ReportRow> {
    const res = await this.runQuery<ReportRow>(
      `INSERT INTO "reports" (
         "buyer_id",
         "seller_id",
         "post_id",
         "reason_code",
         "description",
         "status",
         "response_deadline_at",
         "created_at"
       )
       VALUES (
         $1,
         $2,
         $3,
         $4,
         $5,
         $6,
         clock_timestamp() + ($7::int * INTERVAL '1 hour'),
         clock_timestamp()
       )
       RETURNING ${REPORT_SELECT_COLUMNS};`,
      [
        params.buyerId,
        params.sellerId,
        params.postId,
        params.reasonCode,
        params.description,
        params.status,
        params.deadlineHours,
      ],
      client,
    );
    return res.rows[0];
  }

  async findMyReportsPaginated(
    userId: string,
    page: number,
    limit: number,
  ): Promise<{ rows: ReportRow[]; total: number }> {
    const countRes = await this.runQuery<{ total: number }>(
      `SELECT COUNT(*)::int AS "total"
       FROM "reports"
       WHERE "buyer_id" = $1 OR "seller_id" = $1;`,
      [userId],
    );
    const total = countRes.rows[0]?.total ?? 0;
    if (total === 0) {
      return { rows: [], total: 0 };
    }

    const offset = (page - 1) * limit;
    const rowsRes = await this.runQuery<ReportRow>(
      `SELECT ${REPORT_SELECT_COLUMNS}
       FROM "reports"
       WHERE "buyer_id" = $1 OR "seller_id" = $1
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT $2 OFFSET $3;`,
      [userId, limit, offset],
    );

    return { rows: rowsRes.rows, total };
  }

  async findReportById(
    reportId: string,
    client?: PoolClient,
  ): Promise<ReportRow | null> {
    const res = await this.runQuery<ReportRow>(
      `SELECT ${REPORT_SELECT_COLUMNS}
       FROM "reports"
       WHERE "id" = $1
       LIMIT 1;`,
      [reportId],
      client,
    );
    return res.rows[0] ?? null;
  }

  async submitSellerResponse(
    reportId: string,
    response: string,
    evidenceKeys: string[],
    client: PoolClient,
  ): Promise<ReportRow | null> {
    const res = await this.runQuery<ReportRow>(
      `UPDATE "reports"
       SET "seller_response" = $1,
           "seller_evidence_keys" = $2::text[],
           "seller_responded_at" = clock_timestamp(),
           "status" = 'UNDER_REVIEW'
       WHERE "id" = $3
         AND "status" = 'WAITING_SELLER_RESPONSE'
         AND "response_deadline_at" >= clock_timestamp()
       RETURNING ${REPORT_SELECT_COLUMNS};`,
      [response, evidenceKeys, reportId],
      client,
    );
    return res.rows[0] ?? null;
  }

  /**
   * Lists overdue reports still waiting for a seller response, oldest deadline first.
   */
  async findOverdueWaitingReportIds(limit: number): Promise<string[]> {
    const res = await this.runQuery<{ id: string }>(
      `SELECT "id"
       FROM "reports"
       WHERE "status" = 'WAITING_SELLER_RESPONSE'
         AND "response_deadline_at" <= clock_timestamp()
       ORDER BY "response_deadline_at" ASC
       LIMIT $1;`,
      [limit],
    );
    return res.rows.map((row) => row.id);
  }

  /**
   * Atomically transitions an overdue WAITING_SELLER_RESPONSE report to NO_RESPONSE
   * without setting resolved_at/resolved_by/resolution_note (never auto-judges fault).
   */
  async markReportNoResponse(
    reportId: string,
    client: PoolClient,
  ): Promise<ReportRow | null> {
    const res = await this.runQuery<ReportRow>(
      `UPDATE "reports"
       SET "status" = 'NO_RESPONSE'
       WHERE "id" = $1
         AND "status" = 'WAITING_SELLER_RESPONSE'
         AND "response_deadline_at" <= clock_timestamp()
       RETURNING ${REPORT_SELECT_COLUMNS};`,
      [reportId],
      client,
    );
    return res.rows[0] ?? null;
  }

  async incrementSellerNoResponseCount(
    sellerId: string,
    client: PoolClient,
  ): Promise<void> {
    await this.runQuery(
      `UPDATE "users"
       SET "no_response_count" = "no_response_count" + 1,
           "updated_at" = clock_timestamp()
       WHERE "id" = $1
         AND "deleted_at" IS NULL;`,
      [sellerId],
      client,
    );
  }

  async insertSystemAuditLog(
    params: {
      action: string;
      targetId: string;
      details: Record<string, unknown>;
    },
    client: PoolClient,
  ): Promise<void> {
    await this.runQuery(
      `INSERT INTO "audit_logs" (
         "actor_type",
         "actor_id",
         "action",
         "target_type",
         "target_id",
         "details"
       )
       VALUES ('SYSTEM', NULL, $1, 'REPORT', $2, $3);`,
      [params.action, params.targetId, JSON.stringify(params.details)],
      client,
    );
  }

  async findActiveAdminIds(client?: PoolClient): Promise<string[]> {
    const res = await this.runQuery<{ id: string }>(
      `SELECT "id"
       FROM "users"
       WHERE "role" = 'ADMIN'
         AND "deleted_at" IS NULL
         AND "verification_status" <> 'SUSPENDED';`,
      [],
      client,
    );
    return res.rows.map((row) => row.id);
  }

  async insertNotification(
    params: {
      recipientId: string;
      type: string;
      title: string;
      content: string;
      referenceId: string;
    },
    client: PoolClient,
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
      `INSERT INTO "notifications" (
         "recipient_id",
         "type",
         "title",
         "content",
         "reference_type",
         "reference_id"
       )
       VALUES ($1, $2, $3, $4, 'REPORT', $5)
       RETURNING "id", "recipient_id", "type", "title", "content", "reference_id", "is_read", "created_at";`,
      [
        params.recipientId,
        params.type,
        params.title,
        params.content,
        params.referenceId,
      ],
      client,
    );
    return res.rows[0];
  }

  async insertAuditLog(
    params: {
      actorId: string;
      action: string;
      targetId: string;
      details: Record<string, unknown>;
    },
    client: PoolClient,
  ): Promise<void> {
    await this.runQuery(
      `INSERT INTO "audit_logs" (
         "actor_type",
         "actor_id",
         "action",
         "target_type",
         "target_id",
         "details"
       )
       VALUES ('USER', $1, $2, 'REPORT', $3, $4);`,
      [
        params.actorId,
        params.action,
        params.targetId,
        JSON.stringify(params.details),
      ],
      client,
    );
  }
}
