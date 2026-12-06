import { Injectable, Logger } from '@nestjs/common';
import { createHash } from 'crypto';
import { PoolClient } from 'pg';
import { PaginatedResult } from '../../common/interfaces/api-response.interface';
import { PostgresService } from '../../database/postgres.service';
import { ListReputationEventsDto } from './dto/list-reputation-events.dto';
import { ReputationRepository } from './repositories/reputation.repository';
import {
  REPUTATION_DEFAULT_SCORE,
  REPUTATION_DEDUCTION_STEP,
  REPUTATION_MAX_SCORE,
  REPUTATION_MIN_SCORE,
  ReputationEvaluationSummary,
  ReputationEventResponse,
  ReputationEventRow,
} from './reputation.types';

const CYCLE_HASH_LENGTH = 16;

/**
 * Raised when a report batch lost the race to another worker and therefore
 * cannot claim exactly `K` reports; the surrounding transaction rolls back so
 * the seller score is never deducted on a partial cycle.
 */
export class CycleClaimConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CycleClaimConflictError';
  }
}

@Injectable()
export class ReputationService {
  private readonly logger = new Logger(ReputationService.name);

  constructor(
    private readonly postgresService: PostgresService,
    private readonly reputationRepository: ReputationRepository,
  ) {}

  /**
   * Deterministic cycle key so replays and concurrent workers collide on
   * `UNIQUE (report_cycle_key)` instead of deducting twice.
   */
  buildReportCycleKey(
    sellerId: string,
    thresholdK: number,
    reportIds: string[],
  ): string {
    const sortedIds = [...reportIds].sort();
    const hash = createHash('sha256')
      .update(sortedIds.join(','))
      .digest('hex')
      .slice(0, CYCLE_HASH_LENGTH);
    return `no_response:${sellerId}:k${thresholdK}:${hash}`;
  }

  /**
   * Pure score math: `-0.1` per cycle, clamped to `[0.0, 5.0]`, rounded to one
   * decimal to match `numeric(2,1)`. At the `0.0` floor the delta is `0.0`
   * (never negative) and the account is never suspended (`BR-18`).
   */
  computeDeductionScores(beforeScoreRaw: number): {
    beforeScore: number;
    afterScore: number;
    delta: number;
  } {
    const safeBefore = Number.isFinite(beforeScoreRaw)
      ? beforeScoreRaw
      : REPUTATION_DEFAULT_SCORE;
    const clamped = Math.min(
      REPUTATION_MAX_SCORE,
      Math.max(REPUTATION_MIN_SCORE, safeBefore),
    );
    const beforeScore = Number(clamped.toFixed(1));
    const afterScore = Math.max(
      REPUTATION_MIN_SCORE,
      Number((beforeScore - REPUTATION_DEDUCTION_STEP).toFixed(1)),
    );
    const delta = Number((afterScore - beforeScore).toFixed(1));

    return { beforeScore, afterScore, delta };
  }

  mapEventRowToResponse(row: ReputationEventRow): ReputationEventResponse {
    return {
      id: row.id,
      sellerId: row.seller_id,
      reportCycleKey: row.report_cycle_key,
      delta: Number(row.delta),
      beforeScore: Number(row.before_score),
      afterScore: Number(row.after_score),
      reason: row.reason,
      createdAt:
        row.created_at instanceof Date
          ? row.created_at.toISOString()
          : new Date(row.created_at).toISOString(),
    };
  }

  /**
   * Deducts `-0.1` for every complete cycle of `K` eligible `NO_RESPONSE`
   * reports and links those reports to the created `reputation_events` row.
   * Idempotent by design: reports with `reputation_event_id` are never picked
   * again and the unique cycle key blocks replays.
   */
  async evaluatePendingCycles(options?: {
    sellerBatchLimit?: number;
  }): Promise<ReputationEvaluationSummary> {
    const thresholdK =
      await this.reputationRepository.getNoResponseThresholdK();

    const sellerBatchLimit = options?.sellerBatchLimit ?? 100;
    const candidateSellerIds =
      await this.reputationRepository.findCandidateSellerIds(
        thresholdK,
        sellerBatchLimit,
      );

    let sellersEvaluated = 0;
    let eventsCreated = 0;
    let reportsLinked = 0;
    let cyclesSkippedIdempotent = 0;

    for (const sellerId of candidateSellerIds) {
      const eligibleReports =
        await this.reputationRepository.findEligibleNoResponseReports(sellerId);
      if (eligibleReports.length < thresholdK) {
        continue;
      }

      sellersEvaluated += 1;

      for (
        let index = 0;
        index + thresholdK <= eligibleReports.length;
        index += thresholdK
      ) {
        const batch = eligibleReports.slice(index, index + thresholdK);
        const reportIds = batch.map((report) => report.id);
        const reportCycleKey = this.buildReportCycleKey(
          sellerId,
          thresholdK,
          reportIds,
        );

        try {
          const applied = await this.postgresService.withTransaction(
            async (client) =>
              this.applyCycle(
                { sellerId, thresholdK, reportIds, reportCycleKey },
                client,
              ),
          );

          if (applied) {
            eventsCreated += 1;
            reportsLinked += reportIds.length;
          } else {
            cyclesSkippedIdempotent += 1;
          }
        } catch (error) {
          if (error instanceof CycleClaimConflictError) {
            this.logger.warn(
              `Skipped reputation cycle ${reportCycleKey}: ${error.message}`,
            );
            cyclesSkippedIdempotent += 1;
            continue;
          }
          throw error;
        }
      }
    }

    return {
      thresholdK,
      sellersEvaluated,
      eventsCreated,
      reportsLinked,
      cyclesSkippedIdempotent,
      hasMoreCandidates: candidateSellerIds.length >= sellerBatchLimit,
    };
  }

  private async applyCycle(
    cycle: {
      sellerId: string;
      thresholdK: number;
      reportIds: string[];
      reportCycleKey: string;
    },
    client: PoolClient,
  ): Promise<boolean> {
    const seller =
      await this.reputationRepository.lockActiveSellerForUpdate(
        cycle.sellerId,
        client,
      );
    if (!seller) {
      return false;
    }

    const { beforeScore, afterScore, delta } =
      this.computeDeductionScores(Number(seller.reputation_score));
    const reason = `Seller reached ${cycle.thresholdK} valid NO_RESPONSE reports in cycle (${cycle.reportCycleKey})`;

    const event =
      await this.reputationRepository.insertReputationEventIdempotent(
        {
          sellerId: cycle.sellerId,
          reportCycleKey: cycle.reportCycleKey,
          delta,
          beforeScore,
          afterScore,
          reason,
        },
        client,
      );
    if (!event) {
      return false;
    }

    const linkedIds =
      await this.reputationRepository.linkReportsToReputationEvent(
        event.id,
        cycle.reportIds,
        client,
      );
    if (linkedIds.length !== cycle.thresholdK) {
      throw new CycleClaimConflictError(
        `expected ${cycle.thresholdK} reports but linked ${linkedIds.length}`,
      );
    }

    await this.reputationRepository.updateSellerReputationScore(
      cycle.sellerId,
      afterScore,
      client,
    );

    await this.reputationRepository.insertSystemAuditLog(
      {
        eventId: event.id,
        sellerId: cycle.sellerId,
        reportCycleKey: cycle.reportCycleKey,
        thresholdK: cycle.thresholdK,
        reportIds: cycle.reportIds,
        beforeScore,
        afterScore,
        delta,
        reason,
      },
      client,
    );

    return true;
  }

  /**
   * Read-only Admin listing (`GET /api/v1/admin/reputation-events`).
   */
  async listReputationEvents(
    query: ListReputationEventsDto,
  ): Promise<PaginatedResult<ReputationEventResponse>> {
    const page = query.page ?? 1;
    const limit = query.limit ?? 20;

    const { rows, total } =
      await this.reputationRepository.listReputationEvents({
        page,
        limit,
        sellerId: query.sellerId,
      });

    return {
      data: rows.map((row) => this.mapEventRowToResponse(row)),
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
