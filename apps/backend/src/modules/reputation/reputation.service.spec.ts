import { PoolClient } from 'pg';
import { PostgresService } from '../../database/postgres.service';
import { ReputationRepository } from './repositories/reputation.repository';
import { CycleClaimConflictError, ReputationService } from './reputation.service';
import {
  EligibleNoResponseReportRow,
  ReputationEventRow,
} from './reputation.types';

describe('ReputationService', () => {
  const clientMock = {} as PoolClient;
  const withTransactionMock = jest.fn();
  const postgresMock = {
    withTransaction: withTransactionMock,
  } as unknown as PostgresService;

  const repoMock = {
    getNoResponseThresholdK: jest.fn(),
    findCandidateSellerIds: jest.fn(),
    findEligibleNoResponseReports: jest.fn(),
    lockActiveSellerForUpdate: jest.fn(),
    insertReputationEventIdempotent: jest.fn(),
    linkReportsToReputationEvent: jest.fn(),
    updateSellerReputationScore: jest.fn(),
    insertSystemAuditLog: jest.fn(),
    listReputationEvents: jest.fn(),
  } as unknown as jest.Mocked<ReputationRepository>;

  const service = new ReputationService(postgresMock, repoMock);

  const buildReports = (count: number): EligibleNoResponseReportRow[] =>
    Array.from({ length: count }, (_, index) => ({
      id: `report-${index + 1}`,
      seller_id: 'seller-1',
      created_at: new Date(`2026-12-0${(index % 9) + 1}T08:00:00Z`),
    }));

  const buildEventRow = (
    reportCycleKey: string,
    beforeScore: number,
    afterScore: number,
  ): ReputationEventRow => ({
    id: 'event-1',
    seller_id: 'seller-1',
    report_cycle_key: reportCycleKey,
    delta: '-0.1',
    before_score: beforeScore.toFixed(1),
    after_score: afterScore.toFixed(1),
    reason: 'cycle',
    created_at: new Date('2026-12-05T10:00:00Z'),
  });

  beforeEach(() => {
    jest.resetAllMocks();
    withTransactionMock.mockImplementation(
      async (cb: (client: PoolClient) => Promise<unknown>) => cb(clientMock),
    );
    repoMock.getNoResponseThresholdK.mockResolvedValue(3);
  });

  it('computes -0.1 per cycle, never below the 0.0 floor, rounded to one decimal', () => {
    expect(service.computeDeductionScores(5)).toEqual({
      beforeScore: 5,
      afterScore: 4.9,
      delta: -0.1,
    });
    expect(service.computeDeductionScores(0.1)).toEqual({
      beforeScore: 0.1,
      afterScore: 0,
      delta: -0.1,
    });
    expect(service.computeDeductionScores(0)).toEqual({
      beforeScore: 0,
      afterScore: 0,
      delta: 0,
    });
    expect(service.computeDeductionScores(4.9)).toEqual({
      beforeScore: 4.9,
      afterScore: 4.8,
      delta: -0.1,
    });
    expect(service.computeDeductionScores(5.4)).toEqual({
      beforeScore: 5,
      afterScore: 4.9,
      delta: -0.1,
    });
    expect(service.computeDeductionScores(-1)).toEqual({
      beforeScore: 0,
      afterScore: 0,
      delta: 0,
    });
    expect(service.computeDeductionScores(Number.NaN)).toEqual({
      beforeScore: 5,
      afterScore: 4.9,
      delta: -0.1,
    });
  });

  it('builds a deterministic, order-independent, bounded report cycle key', () => {
    const key = service.buildReportCycleKey('seller-1', 3, [
      'report-2',
      'report-1',
      'report-3',
    ]);
    expect(key).toBe(
      service.buildReportCycleKey('seller-1', 3, [
        'report-3',
        'report-1',
        'report-2',
      ]),
    );
    expect(key.startsWith('no_response:seller-1:k3:')).toBe(true);
    expect(key.length).toBeLessThanOrEqual(255);

    expect(key).not.toBe(
      service.buildReportCycleKey('seller-1', 3, ['report-1', 'report-2']),
    );
    expect(key).not.toBe(
      service.buildReportCycleKey('seller-2', 3, [
        'report-1',
        'report-2',
        'report-3',
      ]),
    );
  });

  it('creates one event for exactly K reports, links them, and logs SYSTEM audit', async () => {
    repoMock.findCandidateSellerIds.mockResolvedValueOnce(['seller-1']);
    repoMock.findEligibleNoResponseReports.mockResolvedValueOnce(
      buildReports(3),
    );
    repoMock.lockActiveSellerForUpdate.mockResolvedValueOnce({
      id: 'seller-1',
      reputation_score: '5.0',
      no_response_count: 3,
      verification_status: 'APPROVED',
    });
    repoMock.insertReputationEventIdempotent.mockImplementationOnce(
      async (input) => buildEventRow(input.reportCycleKey, 5, 4.9),
    );
    repoMock.linkReportsToReputationEvent.mockImplementationOnce(
      async (_eventId, reportIds) => reportIds,
    );

    const summary = await service.evaluatePendingCycles({
      sellerBatchLimit: 50,
    });

    expect(summary).toEqual({
      thresholdK: 3,
      sellersEvaluated: 1,
      eventsCreated: 1,
      reportsLinked: 3,
      cyclesSkippedIdempotent: 0,
      hasMoreCandidates: false,
    });
    expect(repoMock.findCandidateSellerIds).toHaveBeenCalledWith(3, 50);
    expect(repoMock.insertReputationEventIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        sellerId: 'seller-1',
        delta: -0.1,
        beforeScore: 5,
        afterScore: 4.9,
      }),
      clientMock,
    );
    expect(repoMock.updateSellerReputationScore).toHaveBeenCalledWith(
      'seller-1',
      4.9,
      clientMock,
    );
    expect(repoMock.insertSystemAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        sellerId: 'seller-1',
        thresholdK: 3,
        beforeScore: 5,
        afterScore: 4.9,
        delta: -0.1,
      }),
      clientMock,
    );
  });

  it('processes multiple complete cycles and leaves the remainder for later', async () => {
    repoMock.findCandidateSellerIds.mockResolvedValueOnce(['seller-1']);
    repoMock.findEligibleNoResponseReports.mockResolvedValueOnce(
      buildReports(7),
    );
    repoMock.lockActiveSellerForUpdate
      .mockResolvedValueOnce({
        id: 'seller-1',
        reputation_score: '5.0',
        no_response_count: 7,
        verification_status: 'APPROVED',
      })
      .mockResolvedValueOnce({
        id: 'seller-1',
        reputation_score: '4.9',
        no_response_count: 7,
        verification_status: 'APPROVED',
      });
    repoMock.insertReputationEventIdempotent
      .mockImplementationOnce(async (input) =>
        buildEventRow(input.reportCycleKey, 5, 4.9),
      )
      .mockImplementationOnce(async () =>
        buildEventRow('second-cycle', 4.9, 4.8),
      );
    repoMock.linkReportsToReputationEvent
      .mockImplementationOnce(async (_eventId, reportIds) => reportIds)
      .mockImplementationOnce(async (_eventId, reportIds) => reportIds);

    const summary = await service.evaluatePendingCycles();

    expect(summary.eventsCreated).toBe(2);
    expect(summary.reportsLinked).toBe(6);
    expect(repoMock.updateSellerReputationScore).toHaveBeenLastCalledWith(
      'seller-1',
      4.8,
      clientMock,
    );
    expect(
      repoMock.linkReportsToReputationEvent.mock.calls.map(
        ([, reportIds]) => reportIds,
      ),
    ).toEqual([
      ['report-1', 'report-2', 'report-3'],
      ['report-4', 'report-5', 'report-6'],
    ]);
  });

  it('skips the cycle without touching the score when the cycle key already exists', async () => {
    repoMock.findCandidateSellerIds.mockResolvedValueOnce(['seller-1']);
    repoMock.findEligibleNoResponseReports.mockResolvedValueOnce(
      buildReports(3),
    );
    repoMock.lockActiveSellerForUpdate.mockResolvedValueOnce({
      id: 'seller-1',
      reputation_score: '4.9',
      no_response_count: 3,
      verification_status: 'APPROVED',
    });
    repoMock.insertReputationEventIdempotent.mockResolvedValueOnce(null);

    const summary = await service.evaluatePendingCycles();

    expect(summary).toEqual({
      thresholdK: 3,
      sellersEvaluated: 1,
      eventsCreated: 0,
      reportsLinked: 0,
      cyclesSkippedIdempotent: 1,
      hasMoreCandidates: false,
    });
    expect(repoMock.updateSellerReputationScore).not.toHaveBeenCalled();
    expect(repoMock.insertSystemAuditLog).not.toHaveBeenCalled();
    expect(repoMock.linkReportsToReputationEvent).not.toHaveBeenCalled();
  });

  it('rolls back and skips the cycle when fewer than K reports can be claimed', async () => {
    repoMock.findCandidateSellerIds.mockResolvedValueOnce(['seller-1']);
    repoMock.findEligibleNoResponseReports.mockResolvedValueOnce(
      buildReports(3),
    );
    repoMock.lockActiveSellerForUpdate.mockResolvedValueOnce({
      id: 'seller-1',
      reputation_score: '5.0',
      no_response_count: 3,
      verification_status: 'APPROVED',
    });
    repoMock.insertReputationEventIdempotent.mockImplementationOnce(
      async (input) => buildEventRow(input.reportCycleKey, 5, 4.9),
    );
    repoMock.linkReportsToReputationEvent.mockResolvedValueOnce([
      'report-1',
      'report-2',
    ]);

    const summary = await service.evaluatePendingCycles();

    expect(summary.eventsCreated).toBe(0);
    expect(summary.cyclesSkippedIdempotent).toBe(1);
    expect(repoMock.updateSellerReputationScore).not.toHaveBeenCalled();
    expect(repoMock.insertSystemAuditLog).not.toHaveBeenCalled();
  });

  it('does not evaluate a seller with fewer eligible reports than K and ignores a deleted seller', async () => {
    repoMock.findCandidateSellerIds.mockResolvedValueOnce([
      'seller-1',
      'seller-2',
    ]);
    repoMock.findEligibleNoResponseReports
      .mockResolvedValueOnce(buildReports(2))
      .mockResolvedValueOnce(buildReports(3));
    repoMock.lockActiveSellerForUpdate.mockResolvedValueOnce(null);

    const summary = await service.evaluatePendingCycles();

    expect(summary.sellersEvaluated).toBe(1);
    expect(summary.eventsCreated).toBe(0);
    expect(summary.cyclesSkippedIdempotent).toBe(1);
    expect(repoMock.insertReputationEventIdempotent).not.toHaveBeenCalled();
  });

  it('reports hasMoreCandidates when the candidate query fills the batch', async () => {
    repoMock.findCandidateSellerIds.mockResolvedValueOnce([
      'seller-1',
      'seller-2',
    ]);
    repoMock.findEligibleNoResponseReports.mockResolvedValue(buildReports(0));

    const summary = await service.evaluatePendingCycles({
      sellerBatchLimit: 2,
    });

    expect(summary.hasMoreCandidates).toBe(true);
    expect(summary.eventsCreated).toBe(0);

    repoMock.findCandidateSellerIds.mockResolvedValueOnce(['seller-1']);
    const shortBatch = await service.evaluatePendingCycles({
      sellerBatchLimit: 2,
    });
    expect(shortBatch.hasMoreCandidates).toBe(false);
  });

  it('exposes CycleClaimConflictError for callers to detect a lost race', () => {
    const error = new CycleClaimConflictError('lost race');
    expect(error.name).toBe('CycleClaimConflictError');
    expect(error).toBeInstanceOf(Error);
  });

  it('maps reputation event rows into the OpenAPI ReputationEventPage envelope', async () => {
    repoMock.listReputationEvents.mockResolvedValueOnce({
      rows: [
        buildEventRow('no_response:seller-1:k3:abc', 5, 4.9),
        buildEventRow('no_response:seller-1:k3:def', 4.9, 4.8),
      ],
      total: 12,
    });

    const result = await service.listReputationEvents({
      page: 2,
      limit: 5,
      sellerId: 'seller-1',
    });

    expect(repoMock.listReputationEvents).toHaveBeenCalledWith({
      page: 2,
      limit: 5,
      sellerId: 'seller-1',
    });
    expect(result.meta).toEqual({
      page: 2,
      limit: 5,
      total: 12,
      totalPages: 3,
    });
    expect(result.data[0]).toEqual({
      id: 'event-1',
      sellerId: 'seller-1',
      reportCycleKey: 'no_response:seller-1:k3:abc',
      delta: -0.1,
      beforeScore: 5,
      afterScore: 4.9,
      reason: 'cycle',
      createdAt: '2026-12-05T10:00:00.000Z',
    });
    expect(Object.keys(result.data[0]).sort()).toEqual([
      'afterScore',
      'beforeScore',
      'createdAt',
      'delta',
      'id',
      'reason',
      'reportCycleKey',
      'sellerId',
    ]);
  });

  it('defaults pagination to page 1 and limit 20', async () => {
    repoMock.listReputationEvents.mockResolvedValueOnce({
      rows: [],
      total: 0,
    });

    const result = await service.listReputationEvents({});

    expect(repoMock.listReputationEvents).toHaveBeenCalledWith({
      page: 1,
      limit: 20,
      sellerId: undefined,
    });
    expect(result.meta).toEqual({
      page: 1,
      limit: 20,
      total: 0,
      totalPages: 0,
    });
  });
});
