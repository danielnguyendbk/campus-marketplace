import { Injectable, Logger } from '@nestjs/common';
import { PoolClient, QueryResultRow } from 'pg';
import { PostgresService } from '../../../database/postgres.service';
import {
  DEFAULT_REPUTATION_THRESHOLD_K,
  EligibleNoResponseReportRow,
  MAX_REPUTATION_THRESHOLD_K,
  MIN_REPUTATION_THRESHOLD_K,
  REPUTATION_THRESHOLD_CONFIG_KEY,
  ReputationEventRow,
  SellerReputationRow,
} from '../reputation.types';

const REPUTATION_EVENT_SELECT_COLUMNS = `
  "id",
  "seller_id",
  "report_cycle_key",
  "delta",
  "before_score",
  "after_score",
  "reason",
  "created_at"
`;

const VALID_NO_RESPONSE_REPORTS_CTE = `
  WITH valid_reports AS (
    SELECT
      r."id",
      r."seller_id",
      r."created_at",
      r."reputation_event_id",
      ROW_NUMBER() OVER (
        PARTITION BY r."seller_id", r."buyer_id", r."post_id", r."reason_code"
        ORDER BY r."created_at" ASC, r."id" ASC
      ) AS rn
    FROM "reports" r
    INNER JOIN "users" u ON u."id" = r."seller_id" AND u."deleted_at" IS NULL
    WHERE r."status" = 'NO_RESPONSE'
      AND r."buyer_id" <> r."seller_id"
  )
`;

@Injectable()
export class ReputationRepository {
  private readonly logger = new Logger(ReputationRepository.name);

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
   * Reads the `K` threshold (`3..5`) from `system_configs`, falling back safely
   * to `3` when the row is absent, malformed, out of range, or unreadable.
   * Executes outside an active transaction so read errors never abort tx.
   */
  async getNoResponseThresholdK(): Promise<number> {
    try {
      const res = await this.postgresService.query<{ config_value: string }>(
        `SELECT "config_value"
         FROM "system_configs"
         WHERE "config_key" = $1
         LIMIT 1;`,
        [REPUTATION_THRESHOLD_CONFIG_KEY],
      );

      const raw = res.rows[0]?.config_value?.trim();
      if (!raw || !/^\d+$/.test(raw)) {
        this.logger.warn(
          `Invalid ${REPUTATION_THRESHOLD_CONFIG_KEY}="${raw}" (expected integer ${MIN_REPUTATION_THRESHOLD_K}..${MAX_REPUTATION_THRESHOLD_K}); falling back to ${DEFAULT_REPUTATION_THRESHOLD_K}.`,
        );
        return DEFAULT_REPUTATION_THRESHOLD_K;
      }

      const parsed = Number.parseInt(raw, 10);
      if (
        !Number.isInteger(parsed) ||
        parsed < MIN_REPUTATION_THRESHOLD_K ||
        parsed > MAX_REPUTATION_THRESHOLD_K
      ) {
        this.logger.warn(
          `Invalid ${REPUTATION_THRESHOLD_CONFIG_KEY}="${raw}" (expected integer ${MIN_REPUTATION_THRESHOLD_K}..${MAX_REPUTATION_THRESHOLD_K}); falling back to ${DEFAULT_REPUTATION_THRESHOLD_K}.`,
        );
        return DEFAULT_REPUTATION_THRESHOLD_K;
      }

      return parsed;
    } catch (error) {
      this.logger.warn(
        `Failed to read ${REPUTATION_THRESHOLD_CONFIG_KEY}; falling back to ${DEFAULT_REPUTATION_THRESHOLD_K}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return DEFAULT_REPUTATION_THRESHOLD_K;
    }
  }

  /**
   * Sellers with at least `thresholdK` eligible `NO_RESPONSE` reports, de-duplicated
   * by `(seller_id, buyer_id, post_id, reason_code)` so duplicated or already
   * closed reports never inflate a cycle.
   */
  async findCandidateSellerIds(
    thresholdK: number,
    limit: number,
  ): Promise<string[]> {
    const res = await this.runQuery<{ seller_id: string }>(
      `${VALID_NO_RESPONSE_REPORTS_CTE}
       SELECT "seller_id"
       FROM valid_reports
       WHERE rn = 1
         AND "reputation_event_id" IS NULL
       GROUP BY "seller_id"
       HAVING COUNT(*) >= $1
       ORDER BY MIN("created_at") ASC, "seller_id" ASC
       LIMIT $2;`,
      [thresholdK, limit],
    );
    return res.rows.map((row) => row.seller_id);
  }

  /**
   * Eligible (not yet counted, de-duplicated) `NO_RESPONSE` reports of a seller,
   * oldest first so cycle batches are deterministic.
   */
  async findEligibleNoResponseReports(
    sellerId: string,
  ): Promise<EligibleNoResponseReportRow[]> {
    const res = await this.runQuery<EligibleNoResponseReportRow>(
      `WITH valid_reports AS (
         SELECT
           r."id",
           r."seller_id",
           r."created_at",
           r."reputation_event_id",
           ROW_NUMBER() OVER (
             PARTITION BY r."buyer_id", r."post_id", r."reason_code"
             ORDER BY r."created_at" ASC, r."id" ASC
           ) AS rn
         FROM "reports" r
         WHERE r."seller_id" = $1
           AND r."status" = 'NO_RESPONSE'
           AND r."buyer_id" <> r."seller_id"
       )
       SELECT "id", "seller_id", "created_at"
       FROM valid_reports
       WHERE rn = 1
         AND "reputation_event_id" IS NULL
       ORDER BY "created_at" ASC, "id" ASC;`,
      [sellerId],
    );
    return res.rows;
  }

  async lockActiveSellerForUpdate(
    sellerId: string,
    client: PoolClient,
  ): Promise<SellerReputationRow | null> {
    const res = await this.runQuery<SellerReputationRow>(
      `SELECT "id", "reputation_score", "no_response_count", "verification_status"
       FROM "users"
       WHERE "id" = $1 AND "deleted_at" IS NULL
       FOR UPDATE;`,
      [sellerId],
      client,
    );
    return res.rows[0] ?? null;
  }

  /**
   * Inserts a reputation event guarded by `UNIQUE (report_cycle_key)`.
   * Returns `null` when the cycle key already exists (idempotent replay).
   */
  async insertReputationEventIdempotent(
    params: {
      sellerId: string;
      reportCycleKey: string;
      delta: number;
      beforeScore: number;
      afterScore: number;
      reason: string;
    },
    client: PoolClient,
  ): Promise<ReputationEventRow | null> {
    const res = await this.runQuery<ReputationEventRow>(
      `INSERT INTO "reputation_events" (
         "seller_id",
         "report_cycle_key",
         "delta",
         "before_score",
         "after_score",
         "reason"
       )
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT ("report_cycle_key") DO NOTHING
       RETURNING ${REPUTATION_EVENT_SELECT_COLUMNS};`,
      [
        params.sellerId,
        params.reportCycleKey,
        params.delta,
        params.beforeScore,
        params.afterScore,
        params.reason,
      ],
      client,
    );
    return res.rows[0] ?? null;
  }

  /**
   * Attaches the counted reports to the reputation event. Only `NO_RESPONSE`
   * reports without an existing event are linked (race-safe).
   */
  async linkReportsToReputationEvent(
    reputationEventId: string,
    reportIds: string[],
    client: PoolClient,
  ): Promise<string[]> {
    const res = await this.runQuery<{ id: string }>(
      `UPDATE "reports"
       SET "reputation_event_id" = $1
       WHERE "id" = ANY($2::uuid[])
         AND "status" = 'NO_RESPONSE'
         AND "reputation_event_id" IS NULL
       RETURNING "id";`,
      [reputationEventId, reportIds],
      client,
    );
    return res.rows.map((row) => row.id);
  }

  async updateSellerReputationScore(
    sellerId: string,
    afterScore: number,
    client: PoolClient,
  ): Promise<void> {
    await this.runQuery(
      `UPDATE "users"
       SET "reputation_score" = $1,
           "updated_at" = clock_timestamp()
       WHERE "id" = $2
         AND "deleted_at" IS NULL;`,
      [afterScore, sellerId],
      client,
    );
  }

  async insertSystemAuditLog(
    params: {
      eventId: string;
      sellerId: string;
      reportCycleKey: string;
      thresholdK: number;
      reportIds: string[];
      beforeScore: number;
      afterScore: number;
      delta: number;
      reason: string;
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
       VALUES ('SYSTEM', NULL, 'REPUTATION_DEDUCTED', 'REPUTATION_EVENT', $1, $2::jsonb);`,
      [
        params.eventId,
        JSON.stringify({
          sellerId: params.sellerId,
          reportCycleKey: params.reportCycleKey,
          thresholdK: params.thresholdK,
          reportIds: params.reportIds,
          beforeScore: params.beforeScore,
          afterScore: params.afterScore,
          delta: params.delta,
          reason: params.reason,
        }),
      ],
      client,
    );
  }

  /**
   * Read-only paginated list of reputation events for the Admin audit screen.
   */
  async listReputationEvents(query: {
    page: number;
    limit: number;
    sellerId?: string;
  }): Promise<{ rows: ReputationEventRow[]; total: number }> {
    const params: unknown[] = [];
    let whereSql = '';

    if (query.sellerId) {
      params.push(query.sellerId);
      whereSql = ` WHERE "seller_id" = $1`;
    }

    const countRes = await this.runQuery<{ total: number }>(
      `SELECT COUNT(*)::int AS "total"
       FROM "reputation_events"${whereSql};`,
      params,
    );
    const total = countRes.rows[0]?.total ?? 0;
    if (total === 0) {
      return { rows: [], total: 0 };
    }

    const limitIdx = params.length + 1;
    const offsetIdx = params.length + 2;
    const rowsRes = await this.runQuery<ReputationEventRow>(
      `SELECT ${REPUTATION_EVENT_SELECT_COLUMNS}
       FROM "reputation_events"${whereSql}
       ORDER BY "created_at" DESC, "id" DESC
       LIMIT $${limitIdx} OFFSET $${offsetIdx};`,
      [...params, query.limit, (query.page - 1) * query.limit],
    );

    return { rows: rowsRes.rows, total };
  }
}
