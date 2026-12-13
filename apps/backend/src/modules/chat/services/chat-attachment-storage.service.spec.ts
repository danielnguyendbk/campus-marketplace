import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { NotFoundException } from '@nestjs/common';
import { ChatAttachmentStorageService } from './chat-attachment-storage.service';

describe('ChatAttachmentStorageService', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalStorageDir = process.env.STORAGE_LOCAL_DIR;
  let tempStorageDir: string;
  let service: ChatAttachmentStorageService;

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'cm-chat-att-'));
    process.env.STORAGE_LOCAL_DIR = tempStorageDir;
  });

  afterAll(async () => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalStorageDir === undefined) {
      delete process.env.STORAGE_LOCAL_DIR;
    } else {
      process.env.STORAGE_LOCAL_DIR = originalStorageDir;
    }
    await fs.rm(tempStorageDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    service = new ChatAttachmentStorageService();
  });

  it('generateDownloadUrl returns the binary content endpoint URL', () => {
    expect(service.generateDownloadUrl('conv-1', 'att-1')).toBe(
      '/api/v1/conversations/conv-1/attachments/att-1/content',
    );
  });

  describe('readAttachment (GAP-05 defense-in-depth)', () => {
    it('reads stored file bytes under attachments/', async () => {
      const target = path.join(tempStorageDir, 'attachments', 'conv-1', 'abc_note.txt');
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, Buffer.from('hello-attachment'));

      const buffer = await service.readAttachment('attachments/conv-1/abc_note.txt');
      expect(buffer.toString('utf8')).toBe('hello-attachment');
    });

    it.each([
      'posts/post-1/0.jpg',
      'evidences/user-1/card.jpg',
      '../attachments/x.pdf',
      'attachments/../evidences/user-1/card.jpg',
      'attachments/conv-1/missing.pdf',
    ])('rejects missing or non-chat read key %s with NotFoundException', async (key) => {
      await expect(service.readAttachment(key)).rejects.toThrow(NotFoundException);
    });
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
