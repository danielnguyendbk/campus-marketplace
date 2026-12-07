import { PostgresService } from '../../../database/postgres.service';
import { NotificationsRepository } from './notifications.repository';

describe('NotificationsRepository (CMP-25)', () => {
  let postgresMock: { query: jest.Mock };
  let repo: NotificationsRepository;

  beforeEach(() => {
    postgresMock = { query: jest.fn() };
    repo = new NotificationsRepository(postgresMock as unknown as PostgresService);
  });

  it('scopes queries by recipient_id and supports optional isRead filter', async () => {
    postgresMock.query
      .mockResolvedValueOnce({ rows: [{ total: '1' }] })
      .mockResolvedValueOnce({ rows: [] });

    await repo.listByRecipient({
      recipientId: 'user-1',
      page: 1,
      limit: 20,
      isRead: false,
    });

    expect(postgresMock.query).toHaveBeenNthCalledWith(
      1,
      expect.stringContaining('"recipient_id" = $1 AND "is_read" = $2'),
      ['user-1', false],
    );
    expect(postgresMock.query).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('ORDER BY "created_at" DESC, "id" DESC'),
      ['user-1', false, 20, 0],
    );
  });

  it('updates is_read = true only when id and recipient_id match', async () => {
    postgresMock.query.mockResolvedValueOnce({ rows: [] });
    await repo.markAsRead('notif-1', 'user-1');

    expect(postgresMock.query).toHaveBeenCalledWith(
      expect.stringContaining('WHERE "id" = $1 AND "recipient_id" = $2'),
      ['notif-1', 'user-1'],
    );
  });
});

