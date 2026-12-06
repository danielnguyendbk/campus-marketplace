import { PostgresService } from '../database/postgres.service';
import { ReputationService } from '../modules/reputation/reputation.service';
import { ReputationEvaluationJob } from './reputation-evaluation.job';

describe('ReputationEvaluationJob', () => {
  const withAdvisoryLockMock = jest.fn(
    async (
      _lockKey: number,
      callback: () => Promise<unknown>,
    ): Promise<{ acquired: boolean; result?: unknown }> => ({
      acquired: true,
      result: await callback(),
    }),
  );
  const postgresMock = {
    withAdvisoryLock: withAdvisoryLockMock,
  } as unknown as PostgresService;
  const serviceMock = {
    evaluatePendingCycles: jest.fn(),
  } as unknown as jest.Mocked<ReputationService>;

  let job: ReputationEvaluationJob;

  beforeEach(() => {
    jest.clearAllMocks();
    withAdvisoryLockMock.mockImplementation(
      async (_lockKey: number, callback: () => Promise<unknown>) => ({
        acquired: true,
        result: await callback(),
      }),
    );
    job = new ReputationEvaluationJob(postgresMock, serviceMock);
  });

  it('skips the cycle when the advisory lock is held by another worker', async () => {
    withAdvisoryLockMock.mockResolvedValueOnce({ acquired: false });

    await expect(job.runEvaluationCycle()).resolves.toEqual({
      skippedDueToLock: true,
      thresholdK: 0,
      sellersEvaluated: 0,
      eventsCreated: 0,
      reportsLinked: 0,
      cyclesSkippedIdempotent: 0,
      hasMoreCandidates: false,
    });
    expect(serviceMock.evaluatePendingCycles).not.toHaveBeenCalled();
    expect(withAdvisoryLockMock).toHaveBeenCalledWith(
      420261206,
      expect.any(Function),
    );
  });

  it('loops seller batches until no event is created and stops when no candidates remain', async () => {
    serviceMock.evaluatePendingCycles
      .mockResolvedValueOnce({
        thresholdK: 3,
        sellersEvaluated: 4,
        eventsCreated: 2,
        reportsLinked: 6,
        cyclesSkippedIdempotent: 1,
        hasMoreCandidates: true,
      })
      .mockResolvedValueOnce({
        thresholdK: 3,
        sellersEvaluated: 1,
        eventsCreated: 0,
        reportsLinked: 0,
        cyclesSkippedIdempotent: 0,
        hasMoreCandidates: false,
      });

    await expect(job.runEvaluationCycle()).resolves.toEqual({
      skippedDueToLock: false,
      thresholdK: 3,
      sellersEvaluated: 5,
      eventsCreated: 2,
      reportsLinked: 6,
      cyclesSkippedIdempotent: 1,
      hasMoreCandidates: false,
    });
    expect(serviceMock.evaluatePendingCycles).toHaveBeenCalledTimes(2);
    expect(serviceMock.evaluatePendingCycles).toHaveBeenCalledWith({
      sellerBatchLimit: 100,
    });
  });

  it('stops after one batch when no more candidates remain even if events were created', async () => {
    serviceMock.evaluatePendingCycles.mockResolvedValueOnce({
      thresholdK: 3,
      sellersEvaluated: 2,
      eventsCreated: 2,
      reportsLinked: 6,
      cyclesSkippedIdempotent: 0,
      hasMoreCandidates: false,
    });

    const summary = await job.runEvaluationCycle();

    expect(summary).toEqual({
      skippedDueToLock: false,
      thresholdK: 3,
      sellersEvaluated: 2,
      eventsCreated: 2,
      reportsLinked: 6,
      cyclesSkippedIdempotent: 0,
      hasMoreCandidates: false,
    });
    expect(serviceMock.evaluatePendingCycles).toHaveBeenCalledTimes(1);
  });

  it('propagates the evaluation error and leaves lock release to PostgresService', async () => {
    serviceMock.evaluatePendingCycles.mockRejectedValueOnce(
      new Error('evaluation failed'),
    );

    await expect(job.runEvaluationCycle()).rejects.toThrow('evaluation failed');
    expect(withAdvisoryLockMock).toHaveBeenCalledTimes(1);
  });

  it('does not schedule the cron timer under NODE_ENV=test', () => {
    job.onModuleInit();
    expect(
      (job as unknown as { intervalHandle: NodeJS.Timeout | null })
        .intervalHandle,
    ).toBeNull();
    job.onModuleDestroy();
  });
});
