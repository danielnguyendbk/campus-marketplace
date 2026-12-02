import { PoolClient } from 'pg';
import { PostgresService } from '../../../database/postgres.service';
import {
  DEFAULT_RESPONSE_DEADLINE_HOURS,
  REPORT_RESPONSE_DEADLINE_CONFIG_KEY,
  ReportsRepository,
} from './reports.repository';

describe('ReportsRepository', () => {
  const poolQueryMock = jest.fn();
  const clientQueryMock = jest.fn();
  const postgresMock = { query: poolQueryMock } as unknown as PostgresService;
  const clientMock = { query: clientQueryMock } as unknown as PoolClient;
  const repo = new ReportsRepository(postgresMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('orders conversation member IDs (memberLowId < memberHighId) in checkInteractionEligibility', async () => {
    clientQueryMock.mockResolvedValueOnce({
      rows: [{ has_valid_chat: true, has_phone_reveal: false }],
    });

    const buyerId = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
    const sellerId = '11111111-1111-4111-8111-111111111111';
    const postId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

    const result = await repo.checkInteractionEligibility(
      buyerId,
      sellerId,
      postId,
      clientMock,
    );

    expect(result).toEqual({
      has_valid_chat: true,
      has_phone_reveal: false,
    });
    expect(poolQueryMock).not.toHaveBeenCalled();
    expect(clientQueryMock).toHaveBeenCalledTimes(1);
    const [sql, params] = clientQueryMock.mock.calls[0];
    expect(String(sql)).toContain('last_message_at');
    expect(String(sql)).toContain('FROM "phone_reveal_events"');
    expect(params).toEqual([postId, sellerId, buyerId, buyerId, sellerId]);
  });

  it('reads report_response_deadline_hours from system_configs and falls back to 48 when missing or invalid', async () => {
    clientQueryMock.mockResolvedValueOnce({ rows: [{ config_value: '24' }] });
    await expect(repo.getResponseDeadlineHours(clientMock)).resolves.toBe(24);
    expect(clientQueryMock.mock.calls[0][1]).toEqual([
      REPORT_RESPONSE_DEADLINE_CONFIG_KEY,
    ]);

    clientQueryMock.mockResolvedValueOnce({ rows: [] });
    await expect(repo.getResponseDeadlineHours(clientMock)).resolves.toBe(
      DEFAULT_RESPONSE_DEADLINE_HOURS,
    );

    clientQueryMock.mockResolvedValueOnce({ rows: [{ config_value: '0' }] });
    await expect(repo.getResponseDeadlineHours(clientMock)).resolves.toBe(
      DEFAULT_RESPONSE_DEADLINE_HOURS,
    );

    clientQueryMock.mockResolvedValueOnce({ rows: [{ config_value: '999' }] });
    await expect(repo.getResponseDeadlineHours(clientMock)).resolves.toBe(
      DEFAULT_RESPONSE_DEADLINE_HOURS,
    );

    clientQueryMock.mockResolvedValueOnce({ rows: [{ config_value: '48h' }] });
    await expect(repo.getResponseDeadlineHours(clientMock)).resolves.toBe(
      DEFAULT_RESPONSE_DEADLINE_HOURS,
    );
  });

  it('inserts report with deadlineHours interval and returns created row', async () => {
    const fakeRow = {
      id: 'report-1',
      buyer_id: 'buyer-1',
      seller_id: 'seller-1',
      post_id: 'post-1',
      reason_code: 'MISLEADING_INFO',
      description: 'Sai mô tả',
      status: 'WAITING_SELLER_RESPONSE',
      response_deadline_at: new Date('2026-12-04T12:00:00Z'),
      seller_response: null,
      seller_responded_at: null,
      resolved_by: null,
      resolution_note: null,
      is_early_reviewed: false,
      reputation_event_id: null,
      created_at: new Date('2026-12-02T12:00:00Z'),
      resolved_at: null,
    };
    clientQueryMock.mockResolvedValueOnce({ rows: [fakeRow] });

    const inserted = await repo.insertReport(
      {
        buyerId: 'buyer-1',
        sellerId: 'seller-1',
        postId: 'post-1',
        reasonCode: 'MISLEADING_INFO',
        description: 'Sai mô tả',
        status: 'WAITING_SELLER_RESPONSE',
        deadlineHours: 48,
      },
      clientMock,
    );

    expect(inserted).toEqual(fakeRow);
    const [sql, params] = clientQueryMock.mock.calls[0];
    expect(String(sql)).toContain("INTERVAL '1 hour'");
    expect(params).toEqual([
      'buyer-1',
      'seller-1',
      'post-1',
      'MISLEADING_INFO',
      'Sai mô tả',
      'WAITING_SELLER_RESPONSE',
      48,
    ]);
  });

  it('short-circuits findMyReportsPaginated when total is 0 and paginates newest-first otherwise', async () => {
    poolQueryMock.mockResolvedValueOnce({ rows: [{ total: 0 }] });
    await expect(repo.findMyReportsPaginated('buyer-1', 1, 20)).resolves.toEqual({
      rows: [],
      total: 0,
    });
    expect(poolQueryMock).toHaveBeenCalledTimes(1);

    const row = { id: 'report-2' };
    poolQueryMock
      .mockResolvedValueOnce({ rows: [{ total: 1 }] })
      .mockResolvedValueOnce({ rows: [row] });

    const pageRes = await repo.findMyReportsPaginated('buyer-1', 2, 5);
    expect(pageRes).toEqual({ rows: [row], total: 1 });
    expect(String(poolQueryMock.mock.calls[2][0])).toContain(
      'ORDER BY "created_at" DESC, "id" DESC',
    );
    expect(poolQueryMock.mock.calls[2][1]).toEqual(['buyer-1', 5, 5]);
  });

  it('updates seller response atomically only when status is WAITING_SELLER_RESPONSE', async () => {
    clientQueryMock.mockResolvedValueOnce({ rows: [] });

    const res = await repo.submitSellerResponse(
      'report-1',
      'Đã cập nhật lại thông tin',
      clientMock,
    );

    expect(res).toBeNull();
    const [sql, params] = clientQueryMock.mock.calls[0];
    expect(String(sql)).toContain(`"status" = 'UNDER_REVIEW'`);
    expect(String(sql)).toContain(`"status" = 'WAITING_SELLER_RESPONSE'`);
    expect(params).toEqual(['Đã cập nhật lại thông tin', 'report-1']);
  });
});
