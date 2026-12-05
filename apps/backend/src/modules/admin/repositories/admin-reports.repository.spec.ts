import { PoolClient } from 'pg';
import { PostgresService } from '../../../database/postgres.service';
import { AdminReportsRepository } from './admin-reports.repository';

describe('AdminReportsRepository (CMP-20)', () => {
  let postgresMock: { query: jest.Mock };
  let repo: AdminReportsRepository;

  beforeEach(() => {
    postgresMock = {
      query: jest.fn(),
    };
    repo = new AdminReportsRepository(postgresMock as unknown as PostgresService);
  });

  it('lists reports with priority ordering (UNDER_REVIEW, NO_RESPONSE first) and optional status filter', async () => {
    postgresMock.query
      .mockResolvedValueOnce({ rows: [{ total: '2' }] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await repo.listReports({ page: 2, limit: 10, status: 'UNDER_REVIEW' });
    expect(res).toEqual({ items: [], total: 2 });

    expect(postgresMock.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('WHERE "status" = $1'),
      ['UNDER_REVIEW'],
    );
    expect(postgresMock.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("WHEN 'UNDER_REVIEW' THEN 1"),
      ['UNDER_REVIEW', 10, 10],
    );
  });

  it('supports FOR UPDATE row locking when reading inside a transaction', async () => {
    const clientQuery = jest.fn().mockResolvedValueOnce({ rows: [] });
    const client = { query: clientQuery } as unknown as PoolClient;

    await repo.findReportById('rep-1', client, true);
    expect(clientQuery).toHaveBeenCalledWith(
      expect.stringContaining('LIMIT 1 FOR UPDATE;'),
      ['rep-1'],
    );
  });
});

