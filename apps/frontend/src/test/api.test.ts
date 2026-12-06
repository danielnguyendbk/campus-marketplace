import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { api, ApiClient, ApiError } from '../services/api';
import { webcrypto } from 'node:crypto';
import { authErrorMessage, createAuthApi } from '../features/auth/api';
import { createAuthMockAdapter, MOCK_OTP_CODE } from '../features/auth/mock-adapter';
import { createChatApi } from '../features/chat/api';
import { createPostsApi } from '../features/posts/api';
import type { CreatePostInput } from '../features/posts/types';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('CMP-35 OTP error messages', () => {
  it.each([
    {
      code: 'OTP_ATTEMPTS_EXCEEDED',
      action: 'verify' as const,
      expected:
        'Bạn đã nhập sai OTP quá số lần cho phép. Vui lòng yêu cầu mã mới bằng nút “Gửi lại mã”.',
    },
    {
      code: 'OTP_RATE_LIMITED',
      action: 'request' as const,
      expected: 'Bạn đã yêu cầu mã OTP quá nhiều lần. Vui lòng chờ trước khi gửi lại mã.',
    },
    {
      code: 'UNKNOWN_RATE_LIMIT',
      action: 'verify' as const,
      expected: 'Bạn đã yêu cầu quá nhiều lần. Vui lòng chờ một lát rồi thử lại.',
    },
  ])(
    'maps HTTP 429 $code independently of the server message',
    async ({ code, action, expected }) => {
      const transport = vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: { code, message: 'OTP request rejected' } }), {
          status: 429,
        }),
      );
      const client = createAuthApi('live', transport);
      const failure = await (
        action === 'request'
          ? client.requestOtp({ email: 'student@ptit.edu.vn' })
          : client.verifyOtp({ email: 'student@ptit.edu.vn', code: '000000' })
      ).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(ApiError);
      expect(failure).toMatchObject({ status: 429, code });
      expect(authErrorMessage(failure, action)).toBe(expected);
    },
  );

  it('keeps server failures generic even when an OTP code is present', () => {
    const failure = new ApiError('Internal error details', 500, 'OTP_ATTEMPTS_EXCEEDED');
    expect(authErrorMessage(failure, 'verify')).toBe(
      'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.',
    );
  });
});

describe('CMP-39 posts API', () => {
  const id = 'a23ef463-1a6b-4b2d-a330-0e47edff0217';
  const date = '2026-11-21T09:00:00Z';
  const baseUrl = 'http://localhost:4000/api/v1';
  const fields = {
    title: 'Giáo trình kiểm thử',
    description: 'Dữ liệu giả',
    categoryId: 'BOOKS',
    province: 'TP. Hồ Chí Minh',
  };
  const detail = { ...fields, id, status: 'ACTIVE', createdAt: date, images: [] };
  const sellDetail = { price: 120000, condition: 'Còn tốt', allowPhoneReveal: false };
  const buyRequestDetail = { budgetMin: 0, budgetMax: 150000 };
  const success = (data: unknown, status = 200, meta?: object) =>
    Response.json({ success: true, data, timestamp: date, meta }, { status });

  it('loads all category pages using the existing authenticated client', async () => {
    const transport = vi.fn(async (address: string, _init?: RequestInit) => {
      const { searchParams } = new URL(address);
      const page = Number(searchParams.get('page'));
      return success([{ id: `category-${page}`, name: `Danh mục ${page}` }], 200, {
        page,
        limit: 100,
        total: 101,
        totalPages: 2,
      });
    });
    const client = new ApiClient(baseUrl, transport);
    client.setToken('post-test-token');
    await expect(createPostsApi(client).listPostCategories()).resolves.toEqual([
      { id: 'category-1', name: 'Danh mục 1' },
      { id: 'category-2', name: 'Danh mục 2' },
    ]);
    expect(
      transport.mock.calls.map(([address]) => new URL(address).searchParams.get('page')),
    ).toEqual(['1', '2']);
    expect(new Headers(transport.mock.calls[1][1]?.headers).get('Authorization')).toBe(
      'Bearer post-test-token',
    );
  });

  it('serializes the SELL form as multipart with explicit phone consent and its image', async () => {
    const transport = vi.fn(async (_address: string, _init?: RequestInit) =>
      success({ ...detail, postType: 'SELL', sellDetail }, 201),
    );
    const client = new ApiClient(baseUrl, transport);
    client.setToken('post-test-token');
    const image = new File(['fixture'], 'post.png', { type: 'image/png' });
    const input: CreatePostInput = { ...fields, ...sellDetail, postType: 'SELL', images: [image] };
    await expect(createPostsApi(client).createPost(input)).resolves.toMatchObject({
      id,
      status: 'ACTIVE',
      sellDetail,
    });
    const [address, init] = transport.mock.calls[0];
    expect(address).toBe(`${baseUrl}/posts`);
    expect(init?.method).toBe('POST');
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
    const body = init?.body as FormData;
    expect(body.get('allowPhoneReveal')).toBe('false');
    expect(body.get('price')).toBe('120000');
    expect(body.has('budgetMin')).toBe(false);
    expect(body.getAll('images')).toHaveLength(1);
    expect((body.get('images') as File).name).toBe('post.png');
  });

  it('serializes BUY_REQUEST with a zero minimum and without SELL fields', async () => {
    const transport = vi.fn(async (_address: string, _init?: RequestInit) =>
      success({ ...detail, postType: 'BUY_REQUEST', buyRequestDetail }, 201),
    );
    const client = new ApiClient(baseUrl, transport);
    const input: CreatePostInput = {
      ...fields,
      ...buyRequestDetail,
      postType: 'BUY_REQUEST',
      images: [],
    };
    await expect(createPostsApi(client).createPost(input)).resolves.toMatchObject({
      buyRequestDetail,
    });
    const body = transport.mock.calls[0][1]?.body as FormData;
    expect(Object.fromEntries(body)).toEqual({
      ...fields,
      postType: 'BUY_REQUEST',
      budgetMin: '0',
      budgetMax: '150000',
    });
  });

  it('rejects detail data for a different post ID', async () => {
    const transport = vi.fn(async (_address: string, _init?: RequestInit) =>
      success({ ...detail, postType: 'SELL', sellDetail }),
    );
    const client = new ApiClient(baseUrl, transport);
    const requestedId = 'f1c37d02-01f6-4125-983a-a743df8785e3';
    await expect(createPostsApi(client).getPostDetail(requestedId)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE_DATA',
    });
    expect(transport).toHaveBeenCalledWith(
      `${baseUrl}/posts/${requestedId}`,
      expect.objectContaining({ method: 'GET', cache: 'no-store' }),
    );
  });

  it('blocks create requests before calling the transport for a guest or pending student', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const transport = vi.fn(createAuthMockAdapter({ delayMs: 0 }));
    const client = createAuthApi('mock', transport);
    const input: CreatePostInput = {
      ...fields,
      ...buyRequestDetail,
      postType: 'BUY_REQUEST',
      images: [],
    };
    await expect(client.createPost(input)).rejects.toMatchObject({ status: 401 });
    expect(transport).not.toHaveBeenCalled();
    await client.login({ email: 'sinhvien@ptit.edu.vn', password: 'Campus123!' });
    await expect(client.createPost(input)).rejects.toMatchObject({ status: 403 });
    expect(transport).toHaveBeenCalledTimes(1);
  });
});

describe('CMP-15 chat REST API', () => {
  const baseUrl = 'http://localhost:4000/api/v1';
  const postId = 'a23ef463-1a6b-4b2d-a330-0e47edff0217';
  const conversationId = 'b2be2422-20e7-4cab-8a68-153b2321361c';
  const buyerId = '0d8d830e-11bd-440a-b72e-24c8bd3a519a';
  const sellerId = 'f355bcb9-d090-4c08-a82e-28b5f4c85121';
  const date = '2026-12-05T09:00:00Z';
  const members = [
    { id: buyerId, displayName: 'Người mua', verificationStatus: 'APPROVED' },
    { id: sellerId, displayName: 'Người bán', verificationStatus: 'APPROVED' },
  ];
  const conversation = {
    id: conversationId,
    postId,
    status: 'OPEN',
    members,
    createdAt: date,
    canSend: true,
  };
  const textMessage = {
    id: '6da56320-19c7-4f61-8236-6bf0fe0c51fe',
    conversationId,
    senderId: buyerId,
    type: 'TEXT',
    content: 'Món này còn không?',
    createdAt: date,
    expiresAt: '2027-03-05T09:00:00Z',
  };
  const attachmentMessage = {
    id: 'd2a21a96-e212-43a3-b41d-784740da0cf2',
    conversationId,
    senderId: sellerId,
    type: 'ATTACHMENT',
    attachment: {
      id: '98c3143f-41d3-4b29-aaf0-5a76bbcb5c18',
      fileName: null,
      mimeType: 'image/png',
      sizeBytes: 512,
      status: 'EXPIRED',
      downloadUrl: null,
      expiresAt: '2026-11-25T09:00:00Z',
    },
    createdAt: '2026-10-26T09:00:00Z',
    expiresAt: '2026-11-25T09:00:00Z',
  };
  const session = {
    accessToken: 'chat-test-token',
    tokenType: 'Bearer',
    expiresIn: 3600,
    user: { ...members[0], role: 'USER' },
  };
  const success = (data: unknown, status = 200, meta?: object) =>
    Response.json({ success: true, data, timestamp: date, meta }, { status });

  it('opens a conversation, loads paginated data and sends text with the signed-in token', async () => {
    const conversationsMeta = { page: 2, limit: 1, total: 2, totalPages: 2 };
    const historyMeta = { page: 1, limit: 20, total: 1, totalPages: 1 };
    const transport = vi
      .fn<(address: string, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValueOnce(success(session))
      .mockResolvedValueOnce(success(conversation, 201))
      .mockResolvedValueOnce(success([{ ...conversation, canSend: false }], 200, conversationsMeta))
      .mockResolvedValueOnce(success([attachmentMessage], 200, historyMeta))
      .mockResolvedValueOnce(success(textMessage, 201));
    const client = createAuthApi('live', transport);
    const signal = new AbortController().signal;

    await client.login({ email: 'buyer@ptit.edu.vn', password: 'test-password' });
    try {
      await expect(client.openConversation(postId, signal)).resolves.toMatchObject(conversation);
      await expect(client.listConversations({ page: 2, limit: 1 }, signal)).resolves.toMatchObject({
        data: [{ ...conversation, canSend: false }],
        meta: conversationsMeta,
      });
      await expect(client.listMessages(conversationId, { page: 1, limit: 20 }, signal)).resolves
        .toMatchObject({
          data: [{ ...attachmentMessage, content: null }],
          meta: historyMeta,
        });
      await expect(
        client.sendTextMessage(conversationId, textMessage.content, signal),
      ).resolves.toMatchObject(textMessage);
    } finally {
      client.clearSession();
    }

    const requests = transport.mock.calls.slice(1);
    expect(
      requests.map(([address, init]) => {
        const url = new URL(address);
        return { method: init?.method, endpoint: url.pathname + url.search, body: init?.body };
      }),
    ).toEqual([
      {
        method: 'POST',
        endpoint: '/api/v1/conversations',
        body: JSON.stringify({ postId }),
      },
      { method: 'GET', endpoint: '/api/v1/conversations?page=2&limit=1', body: undefined },
      {
        method: 'GET',
        endpoint: `/api/v1/conversations/${conversationId}/messages?page=1&limit=20`,
        body: undefined,
      },
      {
        method: 'POST',
        endpoint: `/api/v1/conversations/${conversationId}/messages`,
        body: JSON.stringify({ content: textMessage.content }),
      },
    ]);
    for (const [, init] of requests) {
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer chat-test-token');
      expect(init?.signal).toBe(signal);
    }
  });

  it('accepts an empty inbox and preserves its pagination metadata', async () => {
    const meta = { page: 1, limit: 20, total: 0, totalPages: 0 };
    const transport = vi.fn().mockResolvedValue(success([], 200, meta));
    const chat = createChatApi(new ApiClient(baseUrl, transport));

    await expect(chat.listConversations()).resolves.toEqual({ data: [], meta });
  });

  it('rejects a response for a different post or conversation', async () => {
    const meta = { page: 1, limit: 20, total: 1, totalPages: 1 };
    const transport = vi
      .fn()
      .mockResolvedValueOnce(success({ ...conversation, postId: sellerId }, 201))
      .mockResolvedValueOnce(success([{ ...textMessage, conversationId: sellerId }], 200, meta));
    const chat = createChatApi(new ApiClient(baseUrl, transport));

    await expect(chat.openConversation(postId)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE_DATA',
    });
    await expect(chat.listMessages(conversationId)).rejects.toMatchObject({
      code: 'INVALID_RESPONSE_DATA',
    });
  });

  it('requires an approved student session before calling the chat transport', async () => {
    const transport = vi.fn().mockResolvedValue(
      success({
        ...session,
        user: { ...session.user, verificationStatus: 'PENDING' },
      }),
    );
    const client = createAuthApi('live', transport);

    await expect(client.listConversations()).rejects.toMatchObject({ status: 401 });
    expect(transport).not.toHaveBeenCalled();

    await client.login({ email: 'buyer@ptit.edu.vn', password: 'test-password' });
    transport.mockClear();
    try {
      const requests = await Promise.allSettled([
        client.openConversation(postId),
        client.listConversations(),
        client.listMessages(conversationId),
        client.sendTextMessage(conversationId, textMessage.content),
      ]);
      expect(requests).toEqual(
        Array.from({ length: 4 }, () => ({
          status: 'rejected',
          reason: expect.objectContaining({ status: 403, code: 'ACCOUNT_NOT_VERIFIED' }),
        })),
      );
      expect(transport).not.toHaveBeenCalled();
    } finally {
      client.clearSession();
    }
  });
});

describe('ApiClient Request & Envelope Validation Tests', () => {
  let client: ApiClient;

  beforeEach(() => {
    client = new ApiClient('http://localhost:3000/api/v1');
    vi.restoreAllMocks();
  });

  it('unwraps valid { success: true, data, timestamp } envelope correctly', async () => {
    const mockEnvelope = {
      success: true,
      data: { id: 'post-123', title: 'Giáo trình Giải tích 1' },
      timestamp: '2026-11-03T12:00:00.000Z',
    };

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockEnvelope,
      }),
    );

    const result = await client.request<{ id: string; title: string }>('/posts/123');
    expect(result).toEqual({ id: 'post-123', title: 'Giáo trình Giải tích 1' });
  });

  describe('Negative Tests: Strict Envelope Rejection on HTTP 200', () => {
    it('rejects flat payload without envelope with INVALID_RESPONSE_ENVELOPE', async () => {
      const flatPayload = { id: 'post-123', title: 'Giáo trình Giải tích 1' };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => flatPayload,
        }),
      );

      await expect(client.request('/posts/123')).rejects.toThrow(ApiError);
      try {
        await client.request('/posts/123');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.code).toBe('INVALID_RESPONSE_ENVELOPE');
        expect(apiErr.status).toBe(200);
        expect(apiErr.message).toContain('Invalid response envelope');
      }
    });

    it('rejects response with success: false on HTTP 200 with INVALID_RESPONSE_ENVELOPE', async () => {
      const invalidEnvelope = {
        success: false,
        data: null,
        timestamp: '2026-11-03T12:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => invalidEnvelope,
        }),
      );

      await expect(client.request('/test')).rejects.toThrow(ApiError);
      try {
        await client.request('/test');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.code).toBe('INVALID_RESPONSE_ENVELOPE');
      }
    });

    it('rejects response missing "data" property on HTTP 200 with INVALID_RESPONSE_ENVELOPE', async () => {
      const missingData = {
        success: true,
        timestamp: '2026-11-03T12:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => missingData,
        }),
      );

      await expect(client.request('/test')).rejects.toThrow(ApiError);
      try {
        await client.request('/test');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.code).toBe('INVALID_RESPONSE_ENVELOPE');
      }
    });

    it('rejects response missing "timestamp" property on HTTP 200 with INVALID_RESPONSE_ENVELOPE', async () => {
      const missingTimestamp = {
        success: true,
        data: { id: 1 },
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => missingTimestamp,
        }),
      );

      await expect(client.request('/test')).rejects.toThrow(ApiError);
      try {
        await client.request('/test');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.code).toBe('INVALID_RESPONSE_ENVELOPE');
      }
    });

    it('rejects non-JSON response on HTTP 200 with INVALID_JSON instead of returning null', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON at position 0');
          },
        }),
      );

      await expect(client.request('/test')).rejects.toThrow(ApiError);
      try {
        await client.request('/test');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.code).toBe('INVALID_JSON');
        expect(apiErr.status).toBe(200);
      }
    });
  });

  describe('Negative Tests: HTTP Errors & Error Envelopes', () => {
    it('parses structured backend ApiErrorEnvelope correctly on 403 Forbidden', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 403,
          statusText: 'Forbidden',
          json: async () => ({
            error: {
              code: 'ACCOUNT_NOT_VERIFIED',
              message: 'Tài khoản chưa được phê duyệt',
            },
            requestId: 'req-403',
          }),
        }),
      );

      await expect(client.request('/posts')).rejects.toThrow(ApiError);
      try {
        await client.request('/posts');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.status).toBe(403);
        expect(apiErr.code).toBe('ACCOUNT_NOT_VERIFIED');
        expect(apiErr.message).toBe('Tài khoản chưa được phê duyệt');
      }
    });

    it('parses validation error details on 400 Bad Request', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 400,
          statusText: 'Bad Request',
          json: async () => ({
            error: {
              code: 'VALIDATION_FAILED',
              message: 'email must be an email',
              details: [{ field: 'email', message: 'email must be an email' }],
            },
            requestId: 'req-400',
          }),
        }),
      );

      try {
        await client.request('/auth/login');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.status).toBe(400);
        expect(apiErr.code).toBe('VALIDATION_FAILED');
        expect(apiErr.details).toHaveLength(1);
        expect(apiErr.details?.[0].field).toBe('email');
      }
    });

    it('handles non-JSON error response (e.g. 502 Bad Gateway HTML) gracefully', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 502,
          statusText: 'Bad Gateway',
          json: async () => {
            throw new SyntaxError('Unexpected token < in JSON at position 0');
          },
        }),
      );

      await expect(client.request('/posts')).rejects.toThrow(ApiError);
      try {
        await client.request('/posts');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.status).toBe(502);
        expect(apiErr.code).toBe('HTTP_ERROR');
        expect(apiErr.message).toContain('HTTP error 502: Bad Gateway');
      }
    });
  });

  describe('Token management', () => {
    it('attaches Bearer token in Authorization header when token is set', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: { status: 'ok' },
          timestamp: '2026-11-03T12:00:00.000Z',
        }),
      });
      vi.stubGlobal('fetch', mockFetch);

      client.setToken('sample-jwt-token-xyz');
      expect(client.getToken()).toBe('sample-jwt-token-xyz');

      await client.request('/me');
      expect(mockFetch).toHaveBeenCalledWith(
        'http://localhost:3000/api/v1/me',
        expect.objectContaining({
          headers: expect.objectContaining({
            Authorization: 'Bearer sample-jwt-token-xyz',
          }),
        }),
      );
    });
  });

  describe('requestPaginated Envelope Validation', () => {
    it('unwraps valid root-level { success: true, data, meta, timestamp } paginated envelope', async () => {
      const mockPaginatedEnvelope = {
        success: true,
        data: [
          { id: 'p1', title: 'Sách 1' },
          { id: 'p2', title: 'Sách 2' },
        ],
        meta: {
          page: 1,
          limit: 10,
          total: 2,
          totalPages: 1,
        },
        timestamp: '2026-11-03T12:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => mockPaginatedEnvelope,
        }),
      );

      const result = await client.requestPaginated<{ id: string; title: string }>('/posts');
      expect(result.data).toHaveLength(2);
      expect(result.data[0].title).toBe('Sách 1');
      expect(result.meta).toEqual({
        page: 1,
        limit: 10,
        total: 2,
        totalPages: 1,
      });
    });

    it('rejects paginated response if meta is missing', async () => {
      const invalidEnvelope = {
        success: true,
        data: [{ id: 'p1', title: 'Sách 1' }],
        timestamp: '2026-11-03T12:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => invalidEnvelope,
        }),
      );

      await expect(client.requestPaginated('/posts')).rejects.toThrow(ApiError);
      try {
        await client.requestPaginated('/posts');
      } catch (err) {
        const apiErr = err as ApiError;
        expect(apiErr.code).toBe('INVALID_RESPONSE_ENVELOPE');
      }
    });

    it('rejects paginated response if data is not an array', async () => {
      const invalidEnvelope = {
        success: true,
        data: { id: 'single-item' },
        meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
        timestamp: '2026-11-03T12:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => invalidEnvelope,
        }),
      );

      await expect(client.requestPaginated('/posts')).rejects.toThrow(ApiError);
    });

    it('rejects paginated response if meta fields are incomplete', async () => {
      const invalidEnvelope = {
        success: true,
        data: [{ id: 'p1' }],
        meta: { page: 1 }, // missing limit, total, totalPages
        timestamp: '2026-11-03T12:00:00.000Z',
      };

      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => invalidEnvelope,
        }),
      );

      await expect(client.requestPaginated('/posts')).rejects.toThrow(ApiError);
    });
  });
});

describe('CMP-29 authentication contract and explicit mock', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
  });
  const email = 'newstudent@ptit.edu.vn';
  const password = 'Sample123!';
  function setup(options: Parameters<typeof createAuthMockAdapter>[0] = {}) {
    const transport = vi.fn(createAuthMockAdapter({ delayMs: 0, ...options }));
    return { client: createAuthApi('mock', transport), transport };
  }
  async function verified(client: ReturnType<typeof createAuthApi>) {
    await client.requestOtp({ email });
    return client.verifyOtp({ email, code: MOCK_OTP_CODE });
  }
  it('completes registration then login using only the four canonical POST endpoints', async () => {
    const { client, transport } = setup();
    const originalLiveToken = api.getToken();
    const ticket = await verified(client);
    const session = await client.register({
      otpTicket: ticket.otpTicket,
      displayName: 'Sinh viên mới',
      password,
    });
    expect(session.user).toMatchObject({
      role: 'USER',
      verificationStatus: 'PENDING',
      displayName: 'Sinh viên mới',
    });
    client.clearSession();
    const login = await client.login({ email, password });
    expect(login.user.id).toBe(session.user.id);
    expect(api.getToken()).toBe(originalLiveToken);
    expect(transport.mock.calls.map(([url]) => new URL(url).pathname)).toEqual([
      '/api/v1/auth/request-otp',
      '/api/v1/auth/verify-otp',
      '/api/v1/auth/register',
      '/api/v1/auth/login',
    ]);
    expect(transport.mock.calls.every(([, init]) => init?.method === 'POST')).toBe(true);
    expect(JSON.parse(String(transport.mock.calls[2][1]?.body))).toEqual({
      otpTicket: ticket.otpTicket,
      displayName: 'Sinh viên mới',
      password,
    });
    expect(JSON.parse(String(transport.mock.calls[3][1]?.body))).toEqual({ email, password });
  });
  it('refuses reused OTP and reused registration tickets', async () => {
    const { client } = setup();
    const ticket = await verified(client);
    await expect(client.verifyOtp({ email, code: MOCK_OTP_CODE })).rejects.toMatchObject({
      status: 409,
      code: 'OTP_USED',
    });
    const body = { otpTicket: ticket.otpTicket, displayName: 'Sinh viên', password };
    await client.register(body);
    await expect(client.register(body)).rejects.toMatchObject({
      status: 422,
      code: 'INVALID_OTP_TICKET',
    });
  });
  it('rejects a fabricated ticket without creating an account', async () => {
    const { client } = setup();
    await expect(
      client.register({ otpTicket: 'fabricated', displayName: 'Sinh viên', password }),
    ).rejects.toMatchObject({ status: 422 });
    await expect(client.login({ email, password })).rejects.toMatchObject({ status: 401 });
  });
  it('invalidates earlier tickets on resend and expires verification tickets', async () => {
    let clock = Date.now();
    const { client } = setup({ now: () => clock, ticketLifetimeSeconds: 1 });
    const first = await verified(client);
    clock += 31_000;
    await client.requestOtp({ email });
    await expect(
      client.register({ otpTicket: first.otpTicket, displayName: 'Sinh viên', password }),
    ).rejects.toMatchObject({ status: 422 });
    const next = await client.verifyOtp({ email, code: MOCK_OTP_CODE });
    clock += 2000;
    await expect(
      client.register({ otpTicket: next.otpTicket, displayName: 'Sinh viên', password }),
    ).rejects.toMatchObject({ status: 422 });
  });
  it('limits repeated incorrect OTP attempts', async () => {
    const { client } = setup();
    await client.requestOtp({ email });
    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(client.verifyOtp({ email, code: '000000' })).rejects.toMatchObject({
        status: 400,
      });
    }
    await expect(client.verifyOtp({ email, code: MOCK_OTP_CODE })).rejects.toMatchObject({
      status: 429,
    });
  });
  it('still rejects noncanonical envelopes from an injected transport', async () => {
    const transport = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ data: { otpTicket: 'ticket', expiresIn: 600 } })),
      );
    const client = createAuthApi('live', transport);
    await expect(client.verifyOtp({ email, code: MOCK_OTP_CODE })).rejects.toMatchObject({
      code: 'INVALID_RESPONSE_ENVELOPE',
    });
  });
  it('does not silently fall back to mock on a live connection failure', async () => {
    const transport = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    const client = createAuthApi('live', transport);
    expect(client.mode).toBe('live');
    await expect(client.requestOtp({ email })).rejects.toThrow('Failed to fetch');
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it.each(['SUSPENDED', 'INVALID_STATUS'])(
    'rejects an unsafe authentication status: %s',
    async (verificationStatus) => {
      const transport = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            timestamp: new Date().toISOString(),
            data: {
              accessToken: 'example-only',
              tokenType: 'Bearer',
              expiresIn: 3600,
              user: {
                id: '0d8d830e-11bd-440a-b72e-24c8bd3a519a',
                displayName: 'Sinh viên',
                role: 'USER',
                verificationStatus,
              },
            },
          }),
        ),
      );
      await expect(
        createAuthApi('live', transport).login({ email, password }),
      ).rejects.toBeInstanceOf(ApiError);
    },
  );
});

describe('Private image requests', () => {
  const imagePath = '/admin/verifications/download';
  const imageUrl = `/api/v1${imagePath}?ref=fixture&expires=1795230000000&token=fixture`;
  const imageTypes = ['image/png'];

  it.each([
    `https://outside.example${imageUrl}`,
    `//outside.example${imageUrl}`,
    '/api/v1/admin/verifications/another-resource',
  ])('does not send credentials to a URL outside the approved endpoint (%s)', async (url) => {
    const transport = vi.fn();
    const client = new ApiClient('http://localhost:4000/api/v1', transport);
    client.setToken('fixture-token');

    await expect(client.requestPrivateImage(url, imagePath, imageTypes)).rejects.toMatchObject({
      code: 'INVALID_RESOURCE_URL',
    });
    expect(transport).not.toHaveBeenCalled();
  });

  it('rejects a successful response that is not an allowed image', async () => {
    const transport = vi
      .fn()
      .mockResolvedValue(
        new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } }),
      );
    const client = new ApiClient('http://localhost:4000/api/v1', transport);
    client.setToken('fixture-token');

    await expect(client.requestPrivateImage(imageUrl, imagePath, imageTypes)).rejects.toMatchObject(
      {
        code: 'INVALID_IMAGE',
      },
    );
  });
});

describe('Shared session, restricted feed and private evidence contract', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
  });
  async function signedIn(options: Parameters<typeof createAuthMockAdapter>[0] = {}) {
    const transport = vi.fn(createAuthMockAdapter({ delayMs: 0, ...options }));
    const client = createAuthApi('mock', transport);
    await client.login({ email: 'sinhvien@ptit.edu.vn', password: 'Campus123!' });
    return { client, transport };
  }
  const fields = {
    school: 'PTIT',
    major: 'CNTT',
    className: 'D22',
    studentCode: 'DEMO001',
    cohort: '2022',
    province: 'Hồ Chí Minh',
  };
  it('blocks private image requests without an Admin session before calling the server', async () => {
    const imageUrl = '/api/v1/admin/verifications/download?ref=fixture&token=fixture';
    const { client, transport } = await signedIn();
    await expect(client.getAdminEvidenceImage(imageUrl)).rejects.toMatchObject({ status: 403 });
    client.clearSession();
    await expect(client.getAdminEvidenceImage(imageUrl)).rejects.toMatchObject({ status: 401 });
    expect(transport).toHaveBeenCalledTimes(1);
  });
  it('passes the authenticated token to feed and returns only permitted summary fields', async () => {
    const { client, transport } = await signedIn();
    const page = await client.getFeed();
    expect(page.data).toHaveLength(6);
    expect(Object.keys(page.data[0]).sort()).toEqual([
      'createdAt',
      'id',
      'postType',
      'thumbnailUrl',
      'title',
    ]);
    const [url, init] = transport.mock.calls[1];
    expect(new URL(url).pathname).toBe('/api/v1/feed');
    expect(new URL(url).search).toBe('');
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      `Bearer ${client.getSession()?.accessToken}`,
    );
  });
  it('rejects authenticated-only mock routes without a token and blocks pending search', async () => {
    const transport = createAuthMockAdapter({ delayMs: 0 });
    const raw = new ApiClient('http://localhost:3000/api/v1', transport);
    await expect(raw.requestPaginated('/feed', { method: 'GET' })).rejects.toMatchObject({
      status: 401,
    });
    const client = createAuthApi('mock', transport);
    const session = await client.login({ email: 'sinhvien@ptit.edu.vn', password: 'Campus123!' });
    raw.setToken(session.accessToken);
    await expect(raw.requestPaginated('/feed?q=book', { method: 'GET' })).rejects.toMatchObject({
      status: 403,
    });
  });
  it('sends evidence as multipart without forcing a JSON content type, and returns no evidence URL', async () => {
    const { client, transport } = await signedIn();
    const image = new File(['fake-image'], 'demo.png', { type: 'image/png' });
    const result = await client.submitEvidence(fields, image);
    expect(result.status).toBe('PENDING');
    expect(result.submittedAt).toBeTypeOf('string');
    expect(Object.keys(result).sort()).toEqual(['reason', 'status', 'submittedAt']);
    const [url, init] = transport.mock.calls[1];
    expect(new URL(url).pathname).toBe('/api/v1/me/evidence');
    expect(new Headers(init?.headers).has('Content-Type')).toBe(false);
    expect(new Headers(init?.headers).get('Authorization')).toBe(
      `Bearer ${client.getSession()?.accessToken}`,
    );
    const body = init?.body as FormData;
    expect(Array.from(body.keys()).sort()).toEqual([
      'cardImage',
      'className',
      'cohort',
      'major',
      'province',
      'school',
      'studentCode',
    ]);
    const state = await client.getVerification();
    expect(state).not.toHaveProperty('cardImageUrl');
    expect(state).not.toHaveProperty('cardImageRef');
  });
  it('allows REJECTED evidence resubmission to become PENDING, never APPROVED automatically', async () => {
    const { client } = await signedIn({ seedVerificationStatus: 'REJECTED' });
    expect(client.getSession()?.user.verificationStatus).toBe('REJECTED');
    await expect(client.getFeed()).rejects.toMatchObject({ status: 403 });
    await client.submitEvidence(fields, new File(['fake'], 'demo.png', { type: 'image/png' }));
    expect(client.getSession()?.user.verificationStatus).toBe('PENDING');
    await expect(client.getFeed()).resolves.toMatchObject({ meta: { total: 6 } });
  });
  it('accepts a null submission date for a student who has not submitted evidence', async () => {
    const transport = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: { status: 'PENDING', reason: null, submittedAt: null },
          timestamp: '2026-11-20T01:00:00.000Z',
        }),
      ),
    );
    const client = createAuthApi('live', transport);
    await expect(client.getVerification()).resolves.toEqual({
      status: 'PENDING',
      reason: null,
      submittedAt: undefined,
    });
  });
  it('rejects malformed verification and feed data instead of showing an authenticated success', async () => {
    const transport = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: { status: 'UNKNOWN' },
          timestamp: new Date().toISOString(),
        }),
      ),
    );
    const client = createAuthApi('live', transport);
    await expect(client.getVerification()).rejects.toMatchObject({ code: 'INVALID_RESPONSE_DATA' });
    transport.mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          data: [{ id: 'x' }],
          meta: { page: 1, limit: 12, total: 1, totalPages: 1 },
          timestamp: new Date().toISOString(),
        }),
      ),
    );
    await expect(client.getFeed()).rejects.toMatchObject({ code: 'INVALID_RESPONSE_DATA' });
  });
  it('expires the shared session using expiresIn and notifies subscribers', async () => {
    vi.useFakeTimers();
    try {
      const transport = vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            success: true,
            data: {
              accessToken: 'example-only',
              tokenType: 'Bearer',
              expiresIn: 1,
              user: {
                id: '0d8d830e-11bd-440a-b72e-24c8bd3a519a',
                displayName: 'Sinh viên',
                role: 'USER',
                verificationStatus: 'PENDING',
              },
            },
            timestamp: new Date().toISOString(),
          }),
        ),
      );
      const client = createAuthApi('live', transport);
      const notify = vi.fn();
      client.subscribe(notify);
      await client.login({ email: 'student@ptit.edu.vn', password: 'sample-only' });
      expect(client.getSession()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(1001);
      expect(client.getSession()).toBeNull();
      expect(notify).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
