import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { StorageService } from './storage.service';

describe('StorageService', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, NODE_ENV: 'test', PORT: '4000' };
    delete process.env.PUBLIC_MEDIA_BASE_URL;
    delete process.env.UPLOADS_LOCAL_DIR;
    delete process.env.STORAGE_DRIVER;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_PUBLIC_BUCKET;
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('derives public URL from SUPABASE_URL and uploads to Supabase Storage when STORAGE_DRIVER=supabase', async () => {
    const originalFetch = global.fetch;
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, status: 200 } as unknown as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    try {
      process.env.NODE_ENV = 'production';
      process.env.STORAGE_DRIVER = 'supabase';
      process.env.SUPABASE_URL = 'https://ybguidivvmgwxspowkor.supabase.co';
      process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key';
      process.env.SUPABASE_PUBLIC_BUCKET = 'campus-public';

      const service = new StorageService();
      const key = await service.savePostImage(
        'post-supa-1',
        {
          mimetype: 'image/png',
          buffer: Buffer.from('fake-png-bytes'),
        } as Express.Multer.File,
        0,
      );

      expect(fetchMock).toHaveBeenCalledWith(
        `https://ybguidivvmgwxspowkor.supabase.co/storage/v1/object/campus-public/${key}`,
        expect.objectContaining({ method: 'POST' }),
      );
      expect(service.getPublicUrl(key)).toBe(
        `https://ybguidivvmgwxspowkor.supabase.co/storage/v1/object/public/campus-public/${key}`,
      );
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('generates storageKey with expected extension and resolves default local URL', async () => {
    const service = new StorageService();
    const key = await service.savePostImage(
      'post-123',
      {
        mimetype: 'image/png',
        buffer: Buffer.from('fake-png'),
      } as Express.Multer.File,
      0,
    );

    expect(key).toMatch(/^posts\/post-123\/0-[0-9a-f-]+\.png$/);
    expect(service.getPublicUrl(key)).toBe(`http://localhost:4000/uploads/${key}`);
  });

  it('uses PUBLIC_MEDIA_BASE_URL when configured', () => {
    process.env.PUBLIC_MEDIA_BASE_URL = 'https://cdn.campus.local/';
    const service = new StorageService();
    expect(service.getPublicUrl('posts/p1/0-abc.jpg')).toBe(
      'https://cdn.campus.local/posts/p1/0-abc.jpg',
    );
  });

  it('stores uploaded post images under UPLOADS_LOCAL_DIR when configured', async () => {
    const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'campus-uploads-uat-'));
    try {
      process.env.NODE_ENV = 'development';
      process.env.UPLOADS_LOCAL_DIR = tempDir;
      const service = new StorageService();
      const key = await service.savePostImage(
        'post-uat-1',
        {
          mimetype: 'image/jpeg',
          buffer: Buffer.from('fake-jpg'),
        } as Express.Multer.File,
        0,
      );

      const expectedFile = path.join(tempDir, key);
      expect(fs.existsSync(expectedFile)).toBe(true);
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    }
  });
});
