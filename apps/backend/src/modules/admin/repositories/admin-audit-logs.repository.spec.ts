import { PostgresService } from '../../../database/postgres.service';
import { AdminAuditLogsRepository } from './admin-audit-logs.repository';

describe('AdminAuditLogsRepository (CMP-25)', () => {
  let postgresMock: { query: jest.Mock };
  let repo: AdminAuditLogsRepository;

  beforeEach(() => {
    postgresMock = { query: jest.fn() };
    repo = new AdminAuditLogsRepository(postgresMock as unknown as PostgresService);
  });

  it('filters by targetType (case-insensitive) and targetId and orders newest first', async () => {
    postgresMock.query
      .mockResolvedValueOnce({ rows: [{ total: '1' }] })
      .mockResolvedValueOnce({ rows: [] });

    const targetId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const res = await repo.listAuditLogs({
      page: 2,
      limit: 10,
      targetType: 'REPORT',
      targetId,
    });

    expect(res).toEqual({ items: [], total: 1 });
    expect(postgresMock.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('LOWER("target_type") = LOWER($1) AND "target_id" = $2'),
      ['REPORT', targetId],
    );
    expect(postgresMock.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('ORDER BY "created_at" DESC, "id" DESC'),
      ['REPORT', targetId, 10, 10],
    );
  });
});

