import { PostgresService } from '../database/postgres.service';
import { ChatAttachmentStorageService } from '../modules/chat/services/chat-attachment-storage.service';
import { CleanupRetentionJob } from './cleanup-retention.job';

describe('CleanupRetentionJob', () => {
  let queryMock: jest.Mock;
  let deleteAttachmentMock: jest.Mock;
  let job: CleanupRetentionJob;

  beforeEach(() => {
    queryMock = jest.fn();
    deleteAttachmentMock = jest.fn();
    job = new CleanupRetentionJob(
      { query: queryMock } as unknown as PostgresService,
      { deleteAttachment: deleteAttachmentMock } as unknown as ChatAttachmentStorageService,
    );
  });

  it('skips execution when advisory lock is held by another instance', async () => {
    queryMock.mockResolvedValueOnce({ rows: [{ acquired: false }] });

    const summary = await job.runCleanupCycle();
    expect(summary).toEqual({
      skippedDueToLock: true,
      expiredAttachmentsMarked: 0,
      attachmentsDeleted: 0,
      expiredMessagesScrubbed: 0,
      expiredOtpsDeleted: 0,
    });
    expect(queryMock).toHaveBeenCalledTimes(1);
    expect(deleteAttachmentMock).not.toHaveBeenCalled();
  });

  it('expires and deletes attachments, scrubs expired text messages, and cleans stale OTPs', async () => {
    queryMock
      // 1. pg_try_advisory_lock
      .mockResolvedValueOnce({ rows: [{ acquired: true }] })
      // 2. mark ACTIVE attachments EXPIRED
      .mockResolvedValueOnce({ rows: [{ id: 'att-1' }, { id: 'att-2' }] })
      // 3. select EXPIRED attachments to delete
      .mockResolvedValueOnce({
        rows: [
          { id: 'att-1', storage_key: 'attachments/conv-1/a.pdf' },
          { id: 'att-2', storage_key: 'attachments/conv-1/b.png' },
        ],
      })
      // 4. mark successfully deleted attachments as DELETED
      .mockResolvedValueOnce({ rows: [] })
      // 5. scrub expired text messages
      .mockResolvedValueOnce({ rows: [{ id: 'msg-1' }, { id: 'msg-2' }, { id: 'msg-3' }] })
      // 6. delete stale OTPs
      .mockResolvedValueOnce({ rows: [{ id: 'otp-1' }] })
      // 7. pg_advisory_unlock
      .mockResolvedValueOnce({ rows: [] });

    deleteAttachmentMock
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false); // att-2 fails storage delete -> stays EXPIRED for retry

    const summary = await job.runCleanupCycle();

    expect(summary).toEqual({
      skippedDueToLock: false,
      expiredAttachmentsMarked: 2,
      attachmentsDeleted: 1,
      expiredMessagesScrubbed: 3,
      expiredOtpsDeleted: 1,
    });

    expect(deleteAttachmentMock).toHaveBeenCalledWith('attachments/conv-1/a.pdf');
    expect(deleteAttachmentMock).toHaveBeenCalledWith('attachments/conv-1/b.png');
    expect(queryMock).toHaveBeenNthCalledWith(
      4,
      expect.stringContaining('SET "status" = \'DELETED\''),
      [['att-1']],
    );
    expect(queryMock).toHaveBeenLastCalledWith(
      expect.stringContaining('pg_advisory_unlock'),
      expect.any(Array),
    );
  });
});

