import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PostgresService } from '../database/postgres.service';
import { ReportsRepository } from '../modules/reports/repositories/reports.repository';

export interface ReportDeadlineSummary {
  skippedDueToLock: boolean;
  reportsMarkedNoResponse: number;
}

const REPORT_DEADLINE_ADVISORY_LOCK_KEY = 420261205;
const REPORT_BATCH_SIZE = 200;
const MAX_BATCHES_PER_RUN = 20;
const CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Periodic deadline enforcement job (CMP-23 / FR-14 / BR-15):
 * Transitions overdue `WAITING_SELLER_RESPONSE` reports to `NO_RESPONSE`
 * and increments `users.no_response_count` without auto-judging seller fault
 * or touching post visibility / account verification status.
 */
@Injectable()
export class ReportDeadlineJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReportDeadlineJob.name);
  private intervalHandle: NodeJS.Timeout | null = null;

  constructor(
    private readonly postgresService: PostgresService,
    private readonly reportsRepository: ReportsRepository,
  ) {}

  onModuleInit(): void {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.ENABLE_REPORT_DEADLINE_CRON === 'false'
    ) {
      return;
    }

    this.intervalHandle = setInterval(() => {
      void this.runSafely();
    }, CHECK_INTERVAL_MS);
    this.intervalHandle.unref?.();
  }

  onModuleDestroy(): void {
    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }
  }

  private async runSafely(): Promise<void> {
    try {
      const summary = await this.runDeadlineCheckCycle();
      if (!summary.skippedDueToLock && summary.reportsMarkedNoResponse > 0) {
        this.logger.log(
          `Report deadline job finished: reportsMarkedNoResponse=${summary.reportsMarkedNoResponse}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Report deadline job failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async runDeadlineCheckCycle(): Promise<ReportDeadlineSummary> {
    const lockResult = await this.postgresService.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_lock($1) AS "acquired";`,
      [REPORT_DEADLINE_ADVISORY_LOCK_KEY],
    );

    const acquired = lockResult.rows[0]?.acquired;
    if (acquired === false) {
      return {
        skippedDueToLock: true,
        reportsMarkedNoResponse: 0,
      };
    }

    let reportsMarkedNoResponse = 0;

    try {
      for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
        const overdueIds =
          await this.reportsRepository.findOverdueWaitingReportIds(
            REPORT_BATCH_SIZE,
          );
        if (overdueIds.length === 0) {
          break;
        }

        for (const reportId of overdueIds) {
          const transitioned = await this.postgresService.withTransaction(
            async (client) => {
              const updated =
                await this.reportsRepository.markReportNoResponse(
                  reportId,
                  client,
                );
              if (!updated) {
                return false;
              }

              await this.reportsRepository.incrementSellerNoResponseCount(
                updated.seller_id,
                client,
              );

              const adminIds =
                await this.reportsRepository.findActiveAdminIds(client);
              for (const adminId of adminIds) {
                await this.reportsRepository.insertNotification(
                  {
                    recipientId: adminId,
                    type: 'REPORT_NO_RESPONSE',
                    title: 'Báo cáo quá hạn phản hồi',
                    content: `Báo cáo ${updated.id} đã quá hạn giải trình và chuyển sang trạng thái NO_RESPONSE để Admin xem xét.`,
                    referenceId: updated.id,
                  },
                  client,
                );
              }

              await this.reportsRepository.insertNotification(
                {
                  recipientId: updated.seller_id,
                  type: 'REPORT_NO_RESPONSE',
                  title: 'Đã hết thời hạn giải trình báo cáo',
                  content: `Báo cáo ${updated.id} đã hết thời hạn giải trình và chuyển sang trạng thái NO_RESPONSE để Admin xem xét.`,
                  referenceId: updated.id,
                },
                client,
              );

              await this.reportsRepository.insertSystemAuditLog(
                {
                  action: 'REPORT_NO_RESPONSE_TIMEOUT',
                  targetId: updated.id,
                  details: {
                    postId: updated.post_id,
                    sellerId: updated.seller_id,
                    responseDeadlineAt:
                      updated.response_deadline_at instanceof Date
                        ? updated.response_deadline_at.toISOString()
                        : new Date(updated.response_deadline_at).toISOString(),
                  },
                },
                client,
              );

              return true;
            },
          );

          if (transitioned) {
            reportsMarkedNoResponse += 1;
          }
        }

        if (overdueIds.length < REPORT_BATCH_SIZE) {
          break;
        }
      }

      return {
        skippedDueToLock: false,
        reportsMarkedNoResponse,
      };
    } finally {
      if (acquired === true) {
        await this.postgresService
          .query(`SELECT pg_advisory_unlock($1);`, [
            REPORT_DEADLINE_ADVISORY_LOCK_KEY,
          ])
          .catch(() => undefined);
      }
    }
  }
}
