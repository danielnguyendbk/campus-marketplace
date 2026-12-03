import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PostgresService } from '../database/postgres.service';
import { ChatAttachmentStorageService } from '../modules/chat/services/chat-attachment-storage.service';

export interface RetentionCleanupSummary {
  skippedDueToLock: boolean;
  expiredAttachmentsMarked: number;
  attachmentsDeleted: number;
  expiredMessagesScrubbed: number;
  expiredOtpsDeleted: number;
}

interface ExpiredAttachmentRow {
  id: string;
  storage_key: string;
}

const RETENTION_ADVISORY_LOCK_KEY = 420261201;
const ATTACHMENT_BATCH_SIZE = 200;
const MAX_BATCHES_PER_RUN = 50;

/**
 * Daily retention & cleanup job (DB06, FR-12):
 * - Expires & deletes chat attachments older than 1 month (30 days) from storage & marks DELETED.
 * - Scrubs text message contents older than 3 months (90 days) to NULL while keeping audit/metadata.
 * - Purges expired OTP verification records older than 24 hours past expiry.
 */
@Injectable()
export class CleanupRetentionJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CleanupRetentionJob.name);
  private initialTimer: NodeJS.Timeout | null = null;
  private dailyInterval: NodeJS.Timeout | null = null;

  constructor(
    private readonly postgresService: PostgresService,
    private readonly attachmentStorage: ChatAttachmentStorageService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.ENABLE_RETENTION_CRON === 'false') {
      return;
    }

    const msUntilMidnight = this.computeMsUntilNextMidnightUtc();
    this.initialTimer = setTimeout(() => {
      void this.runSafely();
      this.dailyInterval = setInterval(() => {
        void this.runSafely();
      }, 24 * 60 * 60 * 1000);
      this.dailyInterval.unref?.();
    }, msUntilMidnight);
    this.initialTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.initialTimer) {
      clearTimeout(this.initialTimer);
      this.initialTimer = null;
    }
    if (this.dailyInterval) {
      clearInterval(this.dailyInterval);
      this.dailyInterval = null;
    }
  }

  private computeMsUntilNextMidnightUtc(): number {
    const now = new Date();
    const nextMidnight = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0),
    );
    return Math.max(1000, nextMidnight.getTime() - now.getTime());
  }

  private async runSafely(): Promise<void> {
    try {
      const summary = await this.runCleanupCycle();
      this.logger.log(
        `Retention job finished: attachmentsMarked=${summary.expiredAttachmentsMarked}, attachmentsDeleted=${summary.attachmentsDeleted}, messagesScrubbed=${summary.expiredMessagesScrubbed}, otpsDeleted=${summary.expiredOtpsDeleted}`,
      );
    } catch (error) {
      this.logger.error(
        `Retention job failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Deletes EXPIRED chat attachment objects in bounded batches (max `MAX_BATCHES_PER_RUN`
   * batches of `ATTACHMENT_BATCH_SIZE` rows) so a single I/O failure can never loop forever.
   * Failed rows are excluded from subsequent batches within the same run and stay EXPIRED
   * for the next scheduled run.
   */
  private async deleteExpiredAttachmentsInBatches(): Promise<number> {
    let deletedCount = 0;
    const failedIds: string[] = [];

    for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
      const toDeleteRes = await this.postgresService.query<ExpiredAttachmentRow>(
        `SELECT "id", "storage_key"
         FROM "attachments"
         WHERE "expires_at" <= clock_timestamp()
           AND "status" = 'EXPIRED'
           AND "storage_key" LIKE 'attachments/%'
           ${failedIds.length > 0 ? 'AND NOT ("id" = ANY($2::uuid[]))' : ''}
         ORDER BY "expires_at" ASC
         LIMIT $1;`,
        failedIds.length > 0 ? [ATTACHMENT_BATCH_SIZE, failedIds] : [ATTACHMENT_BATCH_SIZE],
      );

      if (toDeleteRes.rows.length === 0) {
        break;
      }

      const deletedIds: string[] = [];
      for (const row of toDeleteRes.rows) {
        const deleted = await this.attachmentStorage.deleteAttachment(row.storage_key);
        if (deleted) {
          deletedIds.push(row.id);
        } else if (!failedIds.includes(row.id)) {
          failedIds.push(row.id);
        }
      }

      if (deletedIds.length > 0) {
        await this.postgresService.query(
          `UPDATE "attachments"
           SET "status" = 'DELETED'
           WHERE "id" = ANY($1::uuid[]);`,
          [deletedIds],
        );
        deletedCount += deletedIds.length;
      }

      if (toDeleteRes.rows.length < ATTACHMENT_BATCH_SIZE) {
        break;
      }
    }

    return deletedCount;
  }

  async runCleanupCycle(): Promise<RetentionCleanupSummary> {
    const lockResult = await this.postgresService.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_lock($1) AS "acquired";`,
      [RETENTION_ADVISORY_LOCK_KEY],
    );

    const acquired = lockResult.rows[0]?.acquired;
    if (acquired === false) {
      return {
        skippedDueToLock: true,
        expiredAttachmentsMarked: 0,
        attachmentsDeleted: 0,
        expiredMessagesScrubbed: 0,
        expiredOtpsDeleted: 0,
      };
    }

    try {
      // 1. Mark overdue ACTIVE attachments as EXPIRED (attachment TTL via expires_at).
      //    Only chat attachments (`attachments/...`) are touched — never post images or evidences.
      const markExpiredRes = await this.postgresService.query<{ id: string }>(
        `UPDATE "attachments"
         SET "status" = 'EXPIRED'
         WHERE "expires_at" <= clock_timestamp()
           AND "status" = 'ACTIVE'
           AND "storage_key" LIKE 'attachments/%'
         RETURNING "id";`,
      );

      // 2. Delete physical objects for EXPIRED attachments and mark them DELETED.
      const attachmentsDeleted = await this.deleteExpiredAttachmentsInBatches();

      // 3. Scrub text message contents past 90-day retention (DB06 / FR-12)
      const messagesRes = await this.postgresService.query<{ id: string }>(
        `UPDATE "messages"
         SET "content" = NULL
         WHERE "expires_at" <= clock_timestamp()
           AND "type" = 'TEXT'
           AND "content" IS NOT NULL
         RETURNING "id";`,
      );

      // 4. Purge stale OTP verification rows 24h past expiration
      const otpRes = await this.postgresService.query<{ id: string }>(
        `DELETE FROM "otp_verifications"
         WHERE "expires_at" <= clock_timestamp() - INTERVAL '1 day'
         RETURNING "id";`,
      );

      return {
        skippedDueToLock: false,
        expiredAttachmentsMarked: markExpiredRes.rows.length,
        attachmentsDeleted,
        expiredMessagesScrubbed: messagesRes.rows.length,
        expiredOtpsDeleted: otpRes.rows.length,
      };
    } finally {
      if (acquired === true) {
        await this.postgresService
          .query(`SELECT pg_advisory_unlock($1);`, [RETENTION_ADVISORY_LOCK_KEY])
          .catch(() => undefined);
      }
    }
  }
}

