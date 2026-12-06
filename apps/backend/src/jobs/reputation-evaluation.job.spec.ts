import { PostgresService } from '../database/postgres.service';
import { ReputationService } from '../modules/reputation/reputation.service';
import { ReputationEvaluationJob } from './reputation-evaluation.job';

describe('ReputationEvaluationJob', () => {
  const queryMock = jest.fn();
  const postgresMock = { query: queryMock } as unknown as PostgresService;
  const serviceMock = {
    evaluatePendingCycles: jest.fn(),
  } as unknown as jest.Mocked<ReputationService>;

  let job: ReputationEvaluationJob;

  beforeEach(() => {
    jest.clearAllMocks();
    job = new ReputationEvaluationJob(postgresMock, serviceMock);
  });

  it('skips the cycle when the advisory lock is held by another worker', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ acquired: false }] });

    await expect(job.runEvaluationCycle()).resolves.toEqual({
      skippedDueToLock: true,
      thresholdK: 0,
      sellersEvaluated: 0,
      eventsCreated: 0,
      reportsLinked: 0,
      cyclesSkippedIdempotent: 0,
    });
    expect(serviceMock.evaluatePendingCycles).not.toHaveBeenCalled();
    expect(queryMock).toHaveBeenCalledTimes(1);
  });

  it('loops seller batches until no event is created and always releases the lock', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ acquired: true }] })
      .mockResolvedValueOnce({ rows: [{ unlocked: true }] });
    serviceMock.evaluatePendingCycles
      .mockResolvedValueOnce({
        thresholdK: 3,
        sellersEvaluated: 4,
        eventsCreated: 2,
        reportsLinked: 6,
        cyclesSkippedIdempotent: 1,
      })
      .mockResolvedValueOnce({
        thresholdK: 3,
        sellersEvaluated: 1,
        eventsCreated: 0,
        reportsLinked: 0,
        cyclesSkippedIdempotent: 0,
      });

    await expect(job.runEvaluationCycle()).resolves.toEqual({
      skippedDueToLock: false,
      thresholdK: 3,
      sellersEvaluated: 5,
      eventsCreated: 2,
      reportsLinked: 6,
      cyclesSkippedIdempotent: 1,
    });
    expect(serviceMock.evaluatePendingCycles).toHaveBeenCalledTimes(2);
    expect(serviceMock.evaluatePendingCycles).toHaveBeenCalledWith({
      sellerBatchLimit: 100,
    });
    expect(queryMock).toHaveBeenLastCalledWith(
      expect.stringContaining('pg_advisory_unlock'),
      [420261206],
    );
  });

  it('releases the advisory lock even when the evaluation throws', async () => {
    queryMock
      .mockResolvedValueOnce({ rows: [{ acquired: true }] })
      .mockResolvedValueOnce({ rows: [{ unlocked: true }] });
    serviceMock.evaluatePendingCycles.mockRejectedValueOnce(
      new Error('evaluation failed'),
    );

    await expect(job.runEvaluationCycle()).rejects.toThrow(
      'evaluation failed',
    );
    expect(queryMock).toHaveBeenLastCalledWith(
      expect.stringContaining('pg_advisory_unlock'),
      [420261206],
    );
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
