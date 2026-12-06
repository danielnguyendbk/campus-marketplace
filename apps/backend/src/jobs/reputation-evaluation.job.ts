import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PostgresService } from '../database/postgres.service';
import { ReputationService } from '../modules/reputation/reputation.service';
import {
  ReputationEvaluationJobSummary,
  ReputationEvaluationSummary,
} from '../modules/reputation/reputation.types';

export const REPUTATION_EVALUATION_ADVISORY_LOCK_KEY = 420261206;

const SELLER_BATCH_SIZE = 100;
const MAX_BATCHES_PER_RUN = 20;
const CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Periodic reputation engine job (CMP-24 / FR-16 / BR-15..BR-18 / AT-08):
 * deducts `-0.1` for every complete cycle of `K` valid `NO_RESPONSE` reports,
 * records a `reputation_events` row plus a `SYSTEM` audit log, and never
 * suspends the seller automatically.
 */
@Injectable()
export class ReputationEvaluationJob implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ReputationEvaluationJob.name);
  private intervalHandle: NodeJS.Timeout | null = null;

  constructor(
    private readonly postgresService: PostgresService,
    private readonly reputationService: ReputationService,
  ) {}

  onModuleInit(): void {
    if (
      process.env.NODE_ENV === 'test' ||
      process.env.ENABLE_REPUTATION_EVALUATION_CRON === 'false'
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
      const summary = await this.runEvaluationCycle();
      if (!summary.skippedDueToLock && summary.eventsCreated > 0) {
        this.logger.log(
          `Reputation evaluation job finished: thresholdK=${summary.thresholdK}, eventsCreated=${summary.eventsCreated}, reportsLinked=${summary.reportsLinked}`,
        );
      }
    } catch (error) {
      this.logger.error(
        `Reputation evaluation job failed: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async runEvaluationCycle(): Promise<ReputationEvaluationJobSummary> {
    const lockResult = await this.postgresService.query<{ acquired: boolean }>(
      `SELECT pg_try_advisory_lock($1) AS "acquired";`,
      [REPUTATION_EVALUATION_ADVISORY_LOCK_KEY],
    );

    const acquired = lockResult.rows[0]?.acquired;
    if (acquired === false) {
      return {
        skippedDueToLock: true,
        thresholdK: 0,
        sellersEvaluated: 0,
        eventsCreated: 0,
        reportsLinked: 0,
        cyclesSkippedIdempotent: 0,
      };
    }

    const totals: ReputationEvaluationSummary = {
      thresholdK: 0,
      sellersEvaluated: 0,
      eventsCreated: 0,
      reportsLinked: 0,
      cyclesSkippedIdempotent: 0,
    };

    try {
      for (let batch = 0; batch < MAX_BATCHES_PER_RUN; batch += 1) {
        const summary = await this.reputationService.evaluatePendingCycles({
          sellerBatchLimit: SELLER_BATCH_SIZE,
        });

        totals.thresholdK = summary.thresholdK;
        totals.sellersEvaluated += summary.sellersEvaluated;
        totals.eventsCreated += summary.eventsCreated;
        totals.reportsLinked += summary.reportsLinked;
        totals.cyclesSkippedIdempotent += summary.cyclesSkippedIdempotent;

        if (summary.eventsCreated === 0) {
          break;
        }
      }

      return { skippedDueToLock: false, ...totals };
    } finally {
      if (acquired === true) {
        await this.postgresService
          .query(`SELECT pg_advisory_unlock($1);`, [
            REPUTATION_EVALUATION_ADVISORY_LOCK_KEY,
          ])
          .catch(() => undefined);
      }
    }
  }
}
