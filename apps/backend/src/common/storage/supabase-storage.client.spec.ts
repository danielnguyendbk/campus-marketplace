import {
  deleteSupabaseObject,
  downloadSupabaseObject,
  getStorageDriver,
  getSupabasePublicMediaBaseUrl,
  getSupabaseStorageConfig,
  uploadSupabaseObject,
} from './supabase-storage.client';

describe('SupabaseStorageClient', () => {
  const originalEnv = process.env;
  const originalFetch = global.fetch;

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.STORAGE_DRIVER;
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.SUPABASE_PUBLIC_BUCKET;
    delete process.env.SUPABASE_PRIVATE_BUCKET;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  afterAll(() => {
    process.env = originalEnv;
    global.fetch = originalFetch;
  });

  it('defaults STORAGE_DRIVER to local and enables supabase when configured', () => {
    expect(getStorageDriver()).toBe('local');
    process.env.STORAGE_DRIVER = 'SUPABASE';
    expect(getStorageDriver()).toBe('supabase');
  });

  it('builds Supabase public media base URL when SUPABASE_URL is set', () => {
    expect(getSupabasePublicMediaBaseUrl()).toBeNull();
    process.env.SUPABASE_URL = 'https://ybguidivvmgwxspowkor.supabase.co/';
    process.env.SUPABASE_PUBLIC_BUCKET = 'campus-public';
    expect(getSupabasePublicMediaBaseUrl()).toBe(
      'https://ybguidivvmgwxspowkor.supabase.co/storage/v1/object/public/campus-public',
    );
  });

  it('throws clear errors when Supabase credentials are missing', () => {
    expect(() => getSupabaseStorageConfig()).toThrow(/SUPABASE_URL/);
    process.env.SUPABASE_URL = 'https://ybguidivvmgwxspowkor.supabase.co';
    expect(() => getSupabaseStorageConfig()).toThrow(/SUPABASE_SERVICE_ROLE_KEY/);
  });

  it('uploads objects via Supabase Storage REST API and rejects path traversal', async () => {
    process.env.SUPABASE_URL = 'https://ybguidivvmgwxspowkor.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'super-secret-service-role-key';

    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
    } as unknown as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    await uploadSupabaseObject(
      'campus-public',
      'posts/post-1/0-test.png',
      Buffer.from('png-bytes'),
      'image/png',
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://ybguidivvmgwxspowkor.supabase.co/storage/v1/object/campus-public/posts/post-1/0-test.png',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          Authorization: 'Bearer super-secret-service-role-key',
          apikey: 'super-secret-service-role-key',
          'Content-Type': 'image/png',
          'x-upsert': 'true',
        }),
      }),
    );

    await expect(
      uploadSupabaseObject(
        'campus-public',
        'posts/../secret.png',
        Buffer.from('bad'),
        'image/png',
      ),
    ).rejects.toThrow(/Invalid object storage key/);
  });

  it('downloads objects and returns null when Supabase reports 404 or 400 object not found', async () => {
    process.env.SUPABASE_URL = 'https://ybguidivvmgwxspowkor.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'super-secret-service-role-key';

    const payload = new Uint8Array([1, 2, 3, 4]).buffer;
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'image/png' }),
        arrayBuffer: async () => payload,
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 404,
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 400,
        text: async () => '{"statusCode":"404","error":"not_found","message":"Object not found"}',
      } as unknown as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    const found = await downloadSupabaseObject('campus-private', 'evidence/u1/card.png');
    expect(found?.contentType).toBe('image/png');
    expect(found?.buffer).toEqual(Buffer.from([1, 2, 3, 4]));

    await expect(
      downloadSupabaseObject('campus-private', 'evidence/u1/missing-404.png'),
    ).resolves.toBeNull();

    await expect(
      downloadSupabaseObject('campus-private', 'evidence/u1/missing-400.png'),
    ).resolves.toBeNull();
  });

  it('deletes objects idempotently and returns false when delete fails with 500', async () => {
    process.env.SUPABASE_URL = 'https://ybguidivvmgwxspowkor.supabase.co';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'super-secret-service-role-key';

    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200 } as unknown as Response)
      .mockResolvedValueOnce({ ok: false, status: 404 } as unknown as Response)
      .mockResolvedValueOnce({ ok: false, status: 500 } as unknown as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    await expect(
      deleteSupabaseObject('campus-private', 'attachments/c1/file.pdf'),
    ).resolves.toBe(true);
    await expect(
      deleteSupabaseObject('campus-private', 'attachments/c1/missing.pdf'),
    ).resolves.toBe(true);
    await expect(
      deleteSupabaseObject('campus-private', 'attachments/c1/error.pdf'),
    ).resolves.toBe(false);
  });
});

