import { ChatAttachmentStorageService } from './chat-attachment-storage.service';

describe('ChatAttachmentStorageService', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  let service: ChatAttachmentStorageService;

  beforeAll(() => {
    process.env.NODE_ENV = 'test';
  });

  afterAll(() => {
    process.env.NODE_ENV = originalNodeEnv;
  });

  beforeEach(() => {
    service = new ChatAttachmentStorageService();
  });

  describe('deleteAttachment (AC5 defense-in-depth)', () => {
    it('deletes chat attachments under the attachments/ prefix', async () => {
      await expect(
        service.deleteAttachment('attachments/conv-1/file.pdf'),
      ).resolves.toBe(true);
    });

    it('normalizes Windows separators before enforcing the prefix', async () => {
      await expect(
        service.deleteAttachment('attachments\\conv-1\\file.pdf'),
      ).resolves.toBe(true);
    });

    it.each([
      'posts/post-1/0.jpg',
      'evidences/user-1/card.jpg',
      'student-cards/user-1/card.jpg',
      '../attachments/x.pdf',
      'attachments/../posts/post-1/0.jpg',
      'attachments/../evidences/user-1/card.jpg',
      'attachments',
      '',
    ])('refuses to delete non-chat or unsafe key: %s', async (storageKey) => {
      await expect(service.deleteAttachment(storageKey)).resolves.toBe(false);
    });
  });
});
