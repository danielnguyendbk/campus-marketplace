import { PoolClient } from 'pg';
import { PostgresService } from '../database/postgres.service';
import { ReportsRepository } from '../modules/reports/repositories/reports.repository';
import { ReportRow } from '../modules/reports/reports.types';
import { ReportDeadlineJob } from './report-deadline.job';

describe('ReportDeadlineJob', () => {
  const clientMock = {} as PoolClient;
  const withTransactionMock = jest.fn(
    async (cb: (client: PoolClient) => Promise<unknown>) => cb(clientMock),
  );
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
    withTransaction: withTransactionMock,
    withAdvisoryLock: withAdvisoryLockMock,
  } as unknown as PostgresService;

  const repoMock = {
    findOverdueWaitingReportIds: jest.fn(),
    markReportNoResponse: jest.fn(),
    incrementSellerNoResponseCount: jest.fn(),
    findActiveAdminIds: jest.fn(),
    insertNotification: jest.fn(),
    insertSystemAuditLog: jest.fn(),
  } as unknown as jest.Mocked<ReportsRepository>;

  let job: ReportDeadlineJob;

  beforeEach(() => {
    jest.clearAllMocks();
    withAdvisoryLockMock.mockImplementation(
      async (_lockKey: number, callback: () => Promise<unknown>) => ({
        acquired: true,
        result: await callback(),
      }),
    );
    job = new ReportDeadlineJob(postgresMock, repoMock);
  });

  it('skips cycle when advisory lock is held by another worker', async () => {
    withAdvisoryLockMock.mockResolvedValueOnce({ acquired: false });

    const summary = await job.runDeadlineCheckCycle();

    expect(summary).toEqual({
      skippedDueToLock: true,
      reportsMarkedNoResponse: 0,
    });
    expect(repoMock.findOverdueWaitingReportIds).not.toHaveBeenCalled();
    expect(withAdvisoryLockMock).toHaveBeenCalledWith(
      420261205,
      expect.any(Function),
    );
  });

  it('transitions overdue WAITING_SELLER_RESPONSE reports to NO_RESPONSE, increments no_response_count, notifies admins & seller, and logs SYSTEM audit', async () => {
    const overdueReport: ReportRow = {
      id: 'report-overdue-1',
      buyer_id: 'buyer-1',
      seller_id: 'seller-1',
      post_id: 'post-1',
      reason_code: 'STALE_SOLD_POST',
      description: 'Đã bán rồi',
      status: 'NO_RESPONSE',
      response_deadline_at: new Date('2026-12-03T10:00:00Z'),
      seller_response: null,
      seller_evidence_keys: [],
      seller_responded_at: null,
      resolved_by: null,
      resolution_note: null,
      is_early_reviewed: false,
      reputation_event_id: null,
      created_at: new Date('2026-12-01T10:00:00Z'),
      resolved_at: null,
    };

    repoMock.findOverdueWaitingReportIds.mockResolvedValueOnce([
      'report-overdue-1',
      'report-raced',
    ]);
    repoMock.markReportNoResponse
      .mockResolvedValueOnce(overdueReport)
      .mockResolvedValueOnce(null);
    repoMock.findActiveAdminIds.mockResolvedValueOnce(['admin-1']);

    const summary = await job.runDeadlineCheckCycle();

    expect(summary).toEqual({
      skippedDueToLock: false,
      reportsMarkedNoResponse: 1,
    });
    expect(repoMock.incrementSellerNoResponseCount).toHaveBeenCalledTimes(1);
    expect(repoMock.incrementSellerNoResponseCount).toHaveBeenCalledWith(
      'seller-1',
      clientMock,
    );
    expect(repoMock.insertNotification).toHaveBeenCalledTimes(2);
    expect(repoMock.insertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: 'admin-1',
        type: 'REPORT_NO_RESPONSE',
        referenceId: 'report-overdue-1',
      }),
      clientMock,
    );
    expect(repoMock.insertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: 'seller-1',
        type: 'REPORT_NO_RESPONSE',
        referenceId: 'report-overdue-1',
      }),
      clientMock,
    );
    expect(repoMock.insertSystemAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'REPORT_NO_RESPONSE_TIMEOUT',
        targetId: 'report-overdue-1',
        details: expect.objectContaining({
          postId: 'post-1',
          sellerId: 'seller-1',
        }),
      }),
      clientMock,
    );
    expect(withAdvisoryLockMock).toHaveBeenCalledWith(
      420261205,
      expect.any(Function),
    );
  });

  it('propagates the transition error and leaves lock release to PostgresService', async () => {
    repoMock.findOverdueWaitingReportIds.mockRejectedValueOnce(
      new Error('deadline scan failed'),
    );

    await expect(job.runDeadlineCheckCycle()).rejects.toThrow(
      'deadline scan failed',
    );
    expect(withAdvisoryLockMock).toHaveBeenCalledTimes(1);
  });
});
