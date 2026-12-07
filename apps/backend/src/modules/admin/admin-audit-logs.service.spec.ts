import { AdminAuditLogsService } from './admin-audit-logs.service';
import { AdminAuditLogRow } from './admin-audit-logs.types';
import { AdminAuditLogsRepository } from './repositories/admin-audit-logs.repository';

describe('AdminAuditLogsService (CMP-25)', () => {
  let repo: jest.Mocked<AdminAuditLogsRepository>;
  let service: AdminAuditLogsService;

  beforeEach(() => {
    repo = {
      listAuditLogs: jest.fn(),
    } as unknown as jest.Mocked<AdminAuditLogsRepository>;
    service = new AdminAuditLogsService(repo);
  });

  it('maps USER and SYSTEM audit logs adhering strictly to AuditLog schema and omits null actorId', async () => {
    const rows: AdminAuditLogRow[] = [
      {
        id: 'audit-1',
        actor_type: 'SYSTEM',
        actor_id: null,
        action: 'REPUTATION_DEDUCTED',
        target_type: 'REPUTATION_EVENT',
        target_id: 'event-1',
        details: {
          beforeScore: 5.0,
          afterScore: 4.9,
          delta: -0.1,
          token: 'secret-should-be-stripped',
        },
        created_at: new Date('2026-12-06T10:00:00.000Z'),
      },
      {
        id: 'audit-2',
        actor_type: 'USER',
        actor_id: 'admin-1',
        action: 'ADMIN_RESOLVE_REPORT',
        target_type: 'REPORT',
        target_id: 'rep-1',
        details: null,
        created_at: new Date('2026-12-06T09:00:00.000Z'),
      },
    ];

    repo.listAuditLogs.mockResolvedValueOnce({ items: rows, total: 2 });

    const page = await service.listAuditLogs({ page: 1, limit: 20 });
    expect(page.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
    expect(page.data[0]).toEqual({
      id: 'audit-1',
      actorType: 'SYSTEM',
      action: 'REPUTATION_DEDUCTED',
      targetType: 'REPUTATION_EVENT',
      targetId: 'event-1',
      details: { beforeScore: 5.0, afterScore: 4.9, delta: -0.1 },
      createdAt: '2026-12-06T10:00:00.000Z',
    });
    expect('actorId' in page.data[0]).toBe(false);

    expect(page.data[1]).toEqual({
      id: 'audit-2',
      actorType: 'USER',
      actorId: 'admin-1',
      action: 'ADMIN_RESOLVE_REPORT',
      targetType: 'REPORT',
      targetId: 'rep-1',
      createdAt: '2026-12-06T09:00:00.000Z',
    });
    expect('details' in page.data[1]).toBe(false);
  });
});

