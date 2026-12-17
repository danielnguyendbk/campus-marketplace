import { Injectable } from '@nestjs/common';
import { PoolClient, QueryResultRow } from 'pg';
import { PostgresService } from '../../../database/postgres.service';
import { AdminReportDecisionValue, AdminReportRow, ReportStatus } from '../admin-reports.types';

const REPORT_COLUMNS = `"id", "buyer_id", "seller_id", "post_id", "reason_code", "description", "status", "response_deadline_at", "seller_response", "seller_evidence_keys", "seller_responded_at", "resolved_by", "resolution_note", "is_early_reviewed", "created_at", "resolved_at"`;

@Injectable()
export class AdminReportsRepository {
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

  async listReports(params: {
    page: number;
    limit: number;
    status?: ReportStatus;
  }): Promise<{ items: AdminReportRow[]; total: number }> {
    const conditions: string[] = [];
    const values: unknown[] = [];

    if (params.status) {
      values.push(params.status);
      conditions.push(`"status" = $${values.length}`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const countRes = await this.postgresService.query<{ total: string }>(
      `SELECT COUNT(*)::text AS "total" FROM "reports" ${whereClause};`,
      values,
    );
    const total = Number(countRes.rows[0]?.total ?? 0);

    const offset = (params.page - 1) * params.limit;
    const dataRes = await this.postgresService.query<AdminReportRow>(
      `SELECT ${REPORT_COLUMNS}
       FROM "reports"
       ${whereClause}
       ORDER BY
         CASE "status"
           WHEN 'UNDER_REVIEW' THEN 1
           WHEN 'NO_RESPONSE' THEN 2
           WHEN 'WAITING_SELLER_RESPONSE' THEN 3
           WHEN 'SUBMITTED' THEN 4
           ELSE 5
         END ASC,
         "created_at" DESC,
         "id" DESC
       LIMIT $${values.length + 1} OFFSET $${values.length + 2};`,
      [...values, params.limit, offset],
    );

    return { items: dataRes.rows, total };
  }

  async findReportById(
    reportId: string,
    client?: PoolClient,
    forUpdate = false,
  ): Promise<AdminReportRow | null> {
    const lockClause = forUpdate ? ' FOR UPDATE' : '';
    const res = await this.runQuery<AdminReportRow>(
      `SELECT ${REPORT_COLUMNS}
       FROM "reports"
       WHERE "id" = $1
       LIMIT 1${lockClause};`,
      [reportId],
      client,
    );
    return res.rows[0] ?? null;
  }

  async resolveReport(
    params: {
      reportId: string;
      status: AdminReportDecisionValue;
      resolvedBy: string;
      resolutionNote: string;
      isEarlyReviewed: boolean;
    },
    client: PoolClient,
  ): Promise<AdminReportRow | null> {
    const res = await this.runQuery<AdminReportRow>(
      `UPDATE "reports"
       SET "status" = $1,
           "resolved_by" = $2,
           "resolution_note" = $3,
           "is_early_reviewed" = $4,
           "resolved_at" = clock_timestamp()
       WHERE "id" = $5
       RETURNING ${REPORT_COLUMNS};`,
      [
        params.status,
        params.resolvedBy,
        params.resolutionNote,
        params.isEarlyReviewed,
        params.reportId,
      ],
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
       VALUES ('USER', $1, $2, 'REPORT', $3, $4);`,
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
      `INSERT INTO "notifications" ("recipient_id", "type", "title", "content", "reference_type", "reference_id")
       VALUES ($1, $2, $3, $4, 'REPORT', $5)
       RETURNING "id", "recipient_id", "type", "title", "content", "reference_id", "is_read", "created_at";`,
      [params.recipientId, params.type, params.title, params.content, params.referenceId],
      client,
    );
    return res.rows[0];
  }
}

