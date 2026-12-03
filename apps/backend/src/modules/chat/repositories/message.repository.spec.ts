import { PostgresService } from '../../../database/postgres.service';
import { MessageRepository } from './message.repository';

describe('MessageRepository', () => {
  const queryMock = jest.fn();
  const withTransactionMock = jest.fn();
  const postgresMock = {
    query: queryMock,
    withTransaction: withTransactionMock,
  } as unknown as PostgresService;
  const repo = new MessageRepository(postgresMock);

  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('findConversationContext', () => {
    it('returns context when conversation exists', async () => {
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            id: 'conv-1',
            post_id: 'post-1',
            member_low_id: 'user-1',
            member_high_id: 'user-2',
            status: 'OPEN',
            post_owner_id: 'user-2',
            post_status: 'ACTIVE',
            post_type: 'SELL',
            member_low_status: 'APPROVED',
            member_high_status: 'APPROVED',
          },
        ],
      });

      const res = await repo.findConversationContext('conv-1');

      expect(res).not.toBeNull();
      expect(res?.id).toBe('conv-1');
      expect(res?.postId).toBe('post-1');
      expect(queryMock).toHaveBeenCalledWith(expect.stringContaining('FROM "conversations" c'), ['conv-1']);
    });

    it('returns null when conversation does not exist', async () => {
      queryMock.mockResolvedValueOnce({ rows: [] });

      const res = await repo.findConversationContext('non-existent');
      expect(res).toBeNull();
    });
  });

  describe('insertTextMessage', () => {
    it('reads retention days from system_configs and computes expires_at from created_at', async () => {
      queryMock.mockResolvedValueOnce({ rows: [{ config_value: '30' }] });

      const clientMock = {
        query: jest.fn(),
      };
      clientMock.query
        .mockResolvedValueOnce({
          rows: [
            {
              id: 'msg-1',
              conversation_id: 'conv-1',
              sender_id: 'user-1',
              type: 'TEXT',
              content: 'hello',
              created_at: new Date(),
              expires_at: new Date(),
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] });

      withTransactionMock.mockImplementationOnce(async (cb) => cb(clientMock));

      const res = await repo.insertTextMessage('conv-1', 'user-1', 'hello');

      expect(res.id).toBe('msg-1');
      expect(res.content).toBe('hello');
      // The config lookup runs on the pool, outside the write transaction.
      expect(queryMock).toHaveBeenCalledTimes(1);
      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining('FROM "system_configs"'),
        ['chat_text_retention_days'],
      );
      // Only write statements are executed inside the transaction client.
      expect(clientMock.query).toHaveBeenCalledTimes(2);
      expect(clientMock.query.mock.calls[0][0]).toContain('INSERT INTO "messages"');
      expect(clientMock.query.mock.calls[0][0]).toContain("INTERVAL '1 day'");
      expect(clientMock.query.mock.calls[0][1]).toEqual(['conv-1', 'user-1', 'hello', 30]);
      expect(clientMock.query.mock.calls[1][0]).toContain('UPDATE "conversations"');
      expect(
        clientMock.query.mock.calls.every(
          (call) => !String(call[0]).includes('system_configs'),
        ),
      ).toBe(true);
    });

    it('falls back to 90 days when chat_text_retention_days is missing', async () => {
      queryMock.mockResolvedValueOnce({ rows: [] });

      const clientMock = { query: jest.fn() };
      clientMock.query
        .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] })
        .mockResolvedValueOnce({ rows: [] });

      withTransactionMock.mockImplementationOnce(async (cb) => cb(clientMock));

      await repo.insertTextMessage('conv-1', 'user-1', 'hello');

      expect(clientMock.query).toHaveBeenCalledTimes(2);
      expect(clientMock.query.mock.calls[0][1]).toEqual(['conv-1', 'user-1', 'hello', 90]);
    });

    it.each(['abc', '0', '366', '-5', '90.5'])(
      'falls back to 90 days when chat_text_retention_days is malformed (%s)',
      async (configValue) => {
        queryMock.mockResolvedValueOnce({ rows: [{ config_value: configValue }] });

        const clientMock = { query: jest.fn() };
        clientMock.query
          .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] })
          .mockResolvedValueOnce({ rows: [] });

        withTransactionMock.mockImplementationOnce(async (cb) => cb(clientMock));

        await repo.insertTextMessage('conv-1', 'user-1', 'hello');

        expect(clientMock.query).toHaveBeenCalledTimes(2);
        expect(clientMock.query.mock.calls[0][1]).toEqual(['conv-1', 'user-1', 'hello', 90]);
      },
    );

    it('falls back to 90 days when the system_configs lookup throws before the transaction opens', async () => {
      queryMock.mockRejectedValueOnce(
        new Error('relation "system_configs" does not exist'),
      );

      const clientMock = { query: jest.fn() };
      clientMock.query
        .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] })
        .mockResolvedValueOnce({ rows: [] });

      withTransactionMock.mockImplementationOnce(async (cb) => cb(clientMock));

      await repo.insertTextMessage('conv-1', 'user-1', 'hello');

      // The failing lookup never reaches the transaction client, so the
      // transaction is not aborted (PostgreSQL 25P02 cannot occur).
      expect(queryMock).toHaveBeenCalledTimes(1);
      expect(withTransactionMock).toHaveBeenCalledTimes(1);
      expect(clientMock.query).toHaveBeenCalledTimes(2);
      expect(clientMock.query.mock.calls[0][0]).toContain('INSERT INTO "messages"');
      expect(clientMock.query.mock.calls[0][1]).toEqual(['conv-1', 'user-1', 'hello', 90]);
      expect(clientMock.query.mock.calls[1][0]).toContain('UPDATE "conversations"');
      expect(
        clientMock.query.mock.calls.every(
          (call) => !String(call[0]).includes('system_configs'),
        ),
      ).toBe(true);
    });
  });

  describe('insertAttachmentMessage', () => {
    it('inserts message and attachment in single transaction using attachment retention days', async () => {
      queryMock.mockResolvedValueOnce({ rows: [{ config_value: '45' }] });

      const clientMock = {
        query: jest.fn(),
      };
      clientMock.query
        .mockResolvedValueOnce({
          rows: [
            {
              id: 'msg-1',
              conversation_id: 'conv-1',
              sender_id: 'user-1',
              type: 'ATTACHMENT',
              content: null,
              created_at: new Date(),
              expires_at: new Date(),
            },
          ],
        })
        .mockResolvedValueOnce({
          rows: [
            {
              id: 'att-1',
              message_id: 'msg-1',
              storage_key: 'attachments/conv-1/key.pdf',
              mime_type: 'application/pdf',
              size_bytes: 1024,
              expires_at: new Date(),
              status: 'ACTIVE',
            },
          ],
        })
        .mockResolvedValueOnce({ rows: [] });

      withTransactionMock.mockImplementationOnce(async (cb) => cb(clientMock));

      const res = await repo.insertAttachmentMessage(
        'conv-1',
        'user-1',
        'attachments/conv-1/key.pdf',
        'application/pdf',
        1024,
      );

      expect(res.message.id).toBe('msg-1');
      expect(res.attachment.id).toBe('att-1');
      // The config lookup runs on the pool, outside the write transaction.
      expect(queryMock).toHaveBeenCalledTimes(1);
      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining('FROM "system_configs"'),
        ['chat_attachment_retention_days'],
      );
      expect(clientMock.query).toHaveBeenCalledTimes(3);
      expect(clientMock.query.mock.calls[0][0]).toContain('INSERT INTO "messages"');
      expect(clientMock.query.mock.calls[0][0]).toContain("INTERVAL '1 day'");
      expect(clientMock.query.mock.calls[0][1]).toEqual(['conv-1', 'user-1', 45]);
      expect(clientMock.query.mock.calls[1][0]).toContain('INSERT INTO "attachments"');
      expect(clientMock.query.mock.calls[1][0]).toContain("INTERVAL '1 day'");
      expect(clientMock.query.mock.calls[1][1]).toEqual([
        'msg-1',
        'attachments/conv-1/key.pdf',
        'application/pdf',
        1024,
        45,
      ]);
      expect(clientMock.query.mock.calls[2][0]).toContain('UPDATE "conversations"');
      expect(
        clientMock.query.mock.calls.every(
          (call) => !String(call[0]).includes('system_configs'),
        ),
      ).toBe(true);
    });

    it('falls back to 30 days when chat_attachment_retention_days is missing', async () => {
      queryMock.mockResolvedValueOnce({ rows: [] });

      const clientMock = { query: jest.fn() };
      clientMock.query
        .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'att-1' }] })
        .mockResolvedValueOnce({ rows: [] });

      withTransactionMock.mockImplementationOnce(async (cb) => cb(clientMock));

      await repo.insertAttachmentMessage(
        'conv-1',
        'user-1',
        'attachments/conv-1/key.pdf',
        'application/pdf',
        1024,
      );

      expect(clientMock.query).toHaveBeenCalledTimes(3);
      expect(clientMock.query.mock.calls[0][1]).toEqual(['conv-1', 'user-1', 30]);
      expect(clientMock.query.mock.calls[1][1]).toEqual([
        'msg-1',
        'attachments/conv-1/key.pdf',
        'application/pdf',
        1024,
        30,
      ]);
    });

    it('falls back to 30 days when the system_configs lookup throws before the transaction opens', async () => {
      queryMock.mockRejectedValueOnce(
        new Error('relation "system_configs" does not exist'),
      );

      const clientMock = { query: jest.fn() };
      clientMock.query
        .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }] })
        .mockResolvedValueOnce({ rows: [{ id: 'att-1' }] })
        .mockResolvedValueOnce({ rows: [] });

      withTransactionMock.mockImplementationOnce(async (cb) => cb(clientMock));

      await repo.insertAttachmentMessage(
        'conv-1',
        'user-1',
        'attachments/conv-1/key.pdf',
        'application/pdf',
        1024,
      );

      expect(withTransactionMock).toHaveBeenCalledTimes(1);
      expect(clientMock.query).toHaveBeenCalledTimes(3);
      expect(clientMock.query.mock.calls[0][1]).toEqual(['conv-1', 'user-1', 30]);
      expect(clientMock.query.mock.calls[1][0]).toContain('INSERT INTO "attachments"');
      expect(
        clientMock.query.mock.calls.every(
          (call) => !String(call[0]).includes('system_configs'),
        ),
      ).toBe(true);
    });
  });

  describe('findMessagesByConversationId', () => {
    it('returns list of messages with attachments', async () => {
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            id: 'msg-1',
            conversation_id: 'conv-1',
            sender_id: 'user-1',
            type: 'TEXT',
            content: 'Xin chào',
            created_at: new Date(),
            expires_at: new Date(),
            attachment_id: null,
          },
        ],
      });

      const res = await repo.findMessagesByConversationId('conv-1', 20, 0);

      expect(res).toHaveLength(1);
      expect(res[0].id).toBe('msg-1');
      expect(queryMock).toHaveBeenCalledWith(
        expect.stringContaining('FROM "messages" m'),
        ['conv-1', 20, 0],
      );
    });
  });

  describe('countMessagesByConversationId', () => {
    it('returns total count', async () => {
      queryMock.mockResolvedValueOnce({
        rows: [{ count: 5 }],
      });

      const res = await repo.countMessagesByConversationId('conv-1');
      expect(res).toBe(5);
    });
  });

  describe('findAttachmentById', () => {
    it('returns attachment when found', async () => {
      queryMock.mockResolvedValueOnce({
        rows: [
          {
            id: 'att-1',
            message_id: 'msg-1',
            storage_key: 'attachments/conv-1/att.pdf',
            mime_type: 'application/pdf',
            size_bytes: 1024,
            expires_at: new Date(),
            status: 'ACTIVE',
            conversation_id: 'conv-1',
          },
        ],
      });

      const res = await repo.findAttachmentById('conv-1', 'att-1');

      expect(res).not.toBeNull();
      expect(res?.id).toBe('att-1');
    });

    it('returns null when not found', async () => {
      queryMock.mockResolvedValueOnce({ rows: [] });

      const res = await repo.findAttachmentById('conv-1', 'missing-att');
      expect(res).toBeNull();
    });
  });
});

