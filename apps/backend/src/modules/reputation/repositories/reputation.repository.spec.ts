import { Logger } from '@nestjs/common';
import { PoolClient } from 'pg';
import { PostgresService } from '../../../database/postgres.service';
import {
  DEFAULT_REPUTATION_THRESHOLD_K,
  REPUTATION_THRESHOLD_CONFIG_KEY,
} from '../reputation.types';
import { ReputationRepository } from './reputation.repository';

describe('ReputationRepository', () => {
  const poolQueryMock = jest.fn();
  const clientQueryMock = jest.fn();
  const postgresMock = { query: poolQueryMock } as unknown as PostgresService;
  const clientMock = { query: clientQueryMock } as unknown as PoolClient;
  const repo = new ReputationRepository(postgresMock);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('reads reputation_no_response_threshold_k from system_configs and accepts only 3..5', async () => {
    for (const value of ['3', '4', '5']) {
      poolQueryMock.mockResolvedValueOnce({ rows: [{ config_value: value }] });
      await expect(repo.getNoResponseThresholdK()).resolves.toBe(
        Number(value),
      );
      expect(poolQueryMock.mock.calls[0][1]).toEqual([
        REPUTATION_THRESHOLD_CONFIG_KEY,
      ]);
    }

    expect(clientQueryMock).not.toHaveBeenCalled();
  });

  it('falls back to 3 when the K config is missing, malformed, out of range, or unreadable', async () => {
    poolQueryMock.mockResolvedValueOnce({ rows: [] });
    await expect(repo.getNoResponseThresholdK()).resolves.toBe(
      DEFAULT_REPUTATION_THRESHOLD_K,
    );

    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);

    try {
      for (const value of ['0', '2', '6', '3.5', 'abc', '-1', '']) {
        poolQueryMock.mockResolvedValueOnce({
          rows: [{ config_value: value }],
        });
        await expect(repo.getNoResponseThresholdK()).resolves.toBe(
          DEFAULT_REPUTATION_THRESHOLD_K,
        );
      }

      expect(warnSpy).toHaveBeenCalledTimes(7);
      expect(warnSpy.mock.calls[0][0]).toContain(
        REPUTATION_THRESHOLD_CONFIG_KEY,
      );
      expect(warnSpy.mock.calls[0][0]).toContain(
        String(DEFAULT_REPUTATION_THRESHOLD_K),
      );

      poolQueryMock.mockRejectedValueOnce(new Error('system_configs missing'));
      await expect(repo.getNoResponseThresholdK()).resolves.toBe(
        DEFAULT_REPUTATION_THRESHOLD_K,
      );
      expect(warnSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('Failed to read'),
      );
      expect(warnSpy).toHaveBeenLastCalledWith(
        expect.stringContaining('system_configs missing'),
      );
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('finds candidate sellers from valid NO_RESPONSE reports with dedupe and threshold filters', async () => {
    poolQueryMock.mockResolvedValueOnce({
      rows: [{ seller_id: 'seller-1' }],
    });

    await expect(repo.findCandidateSellerIds(3, 100)).resolves.toEqual([
      'seller-1',
    ]);

    const [sql, params] = poolQueryMock.mock.calls[0];
    const statement = String(sql);
    expect(statement).toContain(`r."status" = 'NO_RESPONSE'`);
    expect(statement).toContain('r."buyer_id" <> r."seller_id"');
    expect(statement).toContain('ROW_NUMBER() OVER');
    expect(statement).toContain('HAVING COUNT(*) >= $1');
    expect(statement).toContain('u."deleted_at" IS NULL');
    // Dedupe happens before the `reputation_event_id` filter so a duplicate
    // whose earliest sibling is already counted can never re-rank to rn = 1.
    expect(statement).not.toMatch(
      /WHERE r\."status" = 'NO_RESPONSE'\s+AND r\."reputation_event_id" IS NULL/,
    );
    expect(statement).toContain(
      'WHERE rn = 1\n         AND "reputation_event_id" IS NULL',
    );
    expect(statement.indexOf('rn = 1')).toBeLessThan(
      statement.lastIndexOf('"reputation_event_id" IS NULL'),
    );
    expect(params).toEqual([3, 100]);
  });

  it('lists eligible NO_RESPONSE reports of a seller de-duplicated and oldest first', async () => {
    poolQueryMock.mockResolvedValueOnce({
      rows: [
        { id: 'report-1', seller_id: 'seller-1', created_at: new Date() },
      ],
    });

    await expect(
      repo.findEligibleNoResponseReports('seller-1'),
    ).resolves.toHaveLength(1);

    const [sql, params] = poolQueryMock.mock.calls[0];
    const statement = String(sql);
    expect(statement).toContain(`r."status" = 'NO_RESPONSE'`);
    expect(statement).toContain('r."buyer_id" <> r."seller_id"');
    expect(statement).toContain(
      'PARTITION BY r."buyer_id", r."post_id", r."reason_code"',
    );
    expect(statement).not.toMatch(
      /WHERE r\."seller_id" = \$1\s+AND r\."status" = 'NO_RESPONSE'\s+AND r\."reputation_event_id" IS NULL/,
    );
    expect(statement).toContain('WHERE rn = 1');
    expect(statement).toContain('AND "reputation_event_id" IS NULL');
    expect(statement).toContain('ORDER BY "created_at" ASC, "id" ASC');
    expect(params).toEqual(['seller-1']);
    expect(clientQueryMock).not.toHaveBeenCalled();
  });

  it('locks the seller row FOR UPDATE and returns null when the account is gone', async () => {
    clientQueryMock.mockResolvedValueOnce({ rows: [] });
    await expect(
      repo.lockActiveSellerForUpdate('seller-1', clientMock),
    ).resolves.toBeNull();

    clientQueryMock.mockResolvedValueOnce({
      rows: [
        {
          id: 'seller-1',
          reputation_score: '5.0',
          no_response_count: 0,
          verification_status: 'APPROVED',
        },
      ],
    });
    await expect(
      repo.lockActiveSellerForUpdate('seller-1', clientMock),
    ).resolves.toEqual(
      expect.objectContaining({ id: 'seller-1', reputation_score: '5.0' }),
    );

    const [sql, params] = clientQueryMock.mock.calls[1];
    expect(String(sql)).toContain('FOR UPDATE');
    expect(String(sql)).toContain('"deleted_at" IS NULL');
    expect(params).toEqual(['seller-1']);
  });

  it('inserts the reputation event idempotently and returns null on conflicting cycle key', async () => {
    const row = {
      id: 'event-1',
      seller_id: 'seller-1',
      report_cycle_key: 'no_response:seller-1:k3:abc',
      delta: '-0.1',
      before_score: '5.0',
      after_score: '4.9',
      reason: 'cycle',
      created_at: new Date(),
    };

    clientQueryMock.mockResolvedValueOnce({ rows: [row] });
    await expect(
      repo.insertReputationEventIdempotent(
        {
          sellerId: 'seller-1',
          reportCycleKey: 'no_response:seller-1:k3:abc',
          delta: -0.1,
          beforeScore: 5,
          afterScore: 4.9,
          reason: 'cycle',
        },
        clientMock,
      ),
    ).resolves.toEqual(row);

    const firstCall = clientQueryMock.mock.calls[0];
    expect(String(firstCall[0])).toContain('ON CONFLICT ("report_cycle_key")');
    expect(String(firstCall[0])).toContain('DO NOTHING');
    expect(firstCall[1]).toEqual([
      'seller-1',
      'no_response:seller-1:k3:abc',
      -0.1,
      5,
      4.9,
      'cycle',
    ]);

    clientQueryMock.mockResolvedValueOnce({ rows: [] });
    await expect(
      repo.insertReputationEventIdempotent(
        {
          sellerId: 'seller-1',
          reportCycleKey: 'no_response:seller-1:k3:abc',
          delta: -0.1,
          beforeScore: 5,
          afterScore: 4.9,
          reason: 'cycle',
        },
        clientMock,
      ),
    ).resolves.toBeNull();
  });

  it('links only unlinked NO_RESPONSE reports to the reputation event', async () => {
    clientQueryMock.mockResolvedValueOnce({
      rows: [{ id: 'report-1' }, { id: 'report-2' }],
    });

    await expect(
      repo.linkReportsToReputationEvent(
        'event-1',
        ['report-1', 'report-2'],
        clientMock,
      ),
    ).resolves.toEqual(['report-1', 'report-2']);

    const [sql, params] = clientQueryMock.mock.calls[0];
    expect(String(sql)).toContain(`"status" = 'NO_RESPONSE'`);
    expect(String(sql)).toContain('"reputation_event_id" IS NULL');
    expect(String(sql)).toContain('ANY($2::uuid[])');
    expect(params).toEqual(['event-1', ['report-1', 'report-2']]);
  });

  it('writes the deducted score, SYSTEM audit log, and paginates the admin list', async () => {
    clientQueryMock.mockResolvedValueOnce({ rows: [] });
    await repo.updateSellerReputationScore('seller-1', 4.9, clientMock);
    expect(String(clientQueryMock.mock.calls[0][0])).toContain(
      `SET "reputation_score" = $1`,
    );
    expect(clientQueryMock.mock.calls[0][1]).toEqual([4.9, 'seller-1']);

    clientQueryMock.mockResolvedValueOnce({ rows: [] });
    await repo.insertSystemAuditLog(
      {
        eventId: 'event-1',
        sellerId: 'seller-1',
        reportCycleKey: 'no_response:seller-1:k3:abc',
        thresholdK: 3,
        reportIds: ['report-1', 'report-2', 'report-3'],
        beforeScore: 5,
        afterScore: 4.9,
        delta: -0.1,
        reason: 'cycle',
      },
      clientMock,
    );
    const [auditSql, auditParams] = clientQueryMock.mock.calls[1];
    expect(String(auditSql)).toContain(`'SYSTEM'`);
    expect(String(auditSql)).toContain(`'REPUTATION_DEDUCTED'`);
    expect(String(auditSql)).toContain(`'REPUTATION_EVENT'`);
    expect(auditParams[0]).toBe('event-1');
    expect(JSON.parse(String(auditParams[1]))).toEqual(
      expect.objectContaining({
        sellerId: 'seller-1',
        thresholdK: 3,
        delta: -0.1,
      }),
    );

    poolQueryMock.mockResolvedValueOnce({ rows: [{ total: 2 }] });
    poolQueryMock.mockResolvedValueOnce({
      rows: [{ id: 'event-1' }, { id: 'event-2' }],
    });
    const listed = await repo.listReputationEvents({ page: 2, limit: 10 });
    expect(listed.total).toBe(2);
    expect(listed.rows).toHaveLength(2);
    const [countSql] = poolQueryMock.mock.calls[0];
    expect(String(countSql)).toContain('COUNT(*)::int');
    const [listSql, listParams] = poolQueryMock.mock.calls[1];
    expect(String(listSql)).toContain(
      'ORDER BY "created_at" DESC, "id" DESC',
    );
    expect(listParams).toEqual([10, 10]);
  });

  it('filters the admin list by sellerId and short-circuits an empty page', async () => {
    poolQueryMock.mockResolvedValueOnce({ rows: [{ total: 1 }] });
    poolQueryMock.mockResolvedValueOnce({ rows: [{ id: 'event-1' }] });

    await repo.listReputationEvents({
      page: 1,
      limit: 20,
      sellerId: 'seller-1',
    });

    const [countSql, countParams] = poolQueryMock.mock.calls[0];
    expect(String(countSql)).toContain(`WHERE "seller_id" = $1`);
    expect(countParams).toEqual(['seller-1']);
    const [listSql, listParams] = poolQueryMock.mock.calls[1];
    expect(String(listSql)).toContain(`WHERE "seller_id" = $1`);
    expect(listParams).toEqual(['seller-1', 20, 0]);

    poolQueryMock.mockResolvedValueOnce({ rows: [{ total: 0 }] });
    await expect(
      repo.listReputationEvents({ page: 1, limit: 20 }),
    ).resolves.toEqual({ rows: [], total: 0 });
    expect(poolQueryMock).toHaveBeenCalledTimes(3);
  });
});
