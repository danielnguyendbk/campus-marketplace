import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { NotificationsService } from './notifications.service';
import { NotificationRow } from './notifications.types';
import { NotificationsRepository } from './repositories/notifications.repository';

describe('NotificationsService (CMP-25)', () => {
  let repo: jest.Mocked<NotificationsRepository>;
  let service: NotificationsService;

  const user: AuthenticatedUser = {
    id: 'user-1',
    schoolEmail: 'sv01@ptithcm.edu.vn',
    role: 'USER',
    verificationStatus: 'APPROVED',
  };

  const makeRow = (overrides: Partial<NotificationRow> = {}): NotificationRow => ({
    id: 'notif-1',
    recipient_id: 'user-1',
    type: 'REPORT_CREATED',
    title: 'Báo cáo mới',
    content: 'Có báo cáo mới cần phản hồi',
    reference_type: 'REPORT',
    reference_id: 'rep-1',
    is_read: false,
    created_at: new Date('2026-12-06T10:00:00.000Z'),
    ...overrides,
  });

  beforeEach(() => {
    repo = {
      listByRecipient: jest.fn(),
      findById: jest.fn(),
      markAsRead: jest.fn(),
    } as unknown as jest.Mocked<NotificationsRepository>;
    service = new NotificationsService(repo);
  });

  it('lists notifications for current user and omits null referenceId per OpenAPI schema', async () => {
    repo.listByRecipient.mockResolvedValueOnce({
      total: 2,
      items: [
        makeRow(),
        makeRow({
          id: 'notif-2',
          reference_type: null,
          reference_id: null,
          is_read: true,
        }),
      ],
    });

    const page = await service.listMyNotifications(user, { page: 1, limit: 20, isRead: false });
    expect(repo.listByRecipient).toHaveBeenCalledWith({
      recipientId: 'user-1',
      page: 1,
      limit: 20,
      isRead: false,
    });
    expect(page.data[0]).toEqual({
      id: 'notif-1',
      type: 'REPORT_CREATED',
      title: 'Báo cáo mới',
      content: 'Có báo cáo mới cần phản hồi',
      referenceType: 'REPORT',
      referenceId: 'rep-1',
      isRead: false,
      createdAt: '2026-12-06T10:00:00.000Z',
    });
    expect('referenceId' in page.data[1]).toBe(false);
    expect(page.data[1].referenceType).toBeNull();
  });

  it('marks own notification as read and rejects missing (404) or foreign (403) notifications', async () => {
    repo.findById.mockResolvedValueOnce(null);
    await expect(service.markNotificationRead(user, 'missing')).rejects.toBeInstanceOf(
      NotFoundException,
    );

    repo.findById.mockResolvedValueOnce(makeRow({ recipient_id: 'other-user' }));
    await expect(service.markNotificationRead(user, 'notif-1')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    repo.findById.mockResolvedValueOnce(makeRow());
    repo.markAsRead.mockResolvedValueOnce(makeRow({ is_read: true }));
    const updated = await service.markNotificationRead(user, 'notif-1');
    expect(updated.isRead).toBe(true);
  });
});

