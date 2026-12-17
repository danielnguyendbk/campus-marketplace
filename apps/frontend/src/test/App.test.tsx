import React from 'react';
import { webcrypto } from 'node:crypto';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import App from '../app/App';
import { api, ApiError } from '../services/api';
import { RegisterForm } from '../features/auth/components/register-form';
import { LoginForm } from '../features/auth/components/login-form';
import { ChatOverlayProvider } from '../features/chat/components/chat-overlay';
import { ChatPage } from '../features/chat/components/chat-page';
import {
  ConversationThread,
  type ConversationView,
} from '../features/chat/components/conversation-thread';
import type { MockConversation } from '../features/chat/mock-conversations';
import type { ChatMessage } from '../features/chat/types';
import { createAuthApi, type AuthApi } from '../features/auth/api';
import { MarketplaceHome } from '../features/marketplace/components/marketplace-home';
import { MarketplaceProfile } from '../features/marketplace/components/marketplace-profile';
import { MarketplaceSearch } from '../features/marketplace/components/marketplace-search';
import { VerificationPage } from '../features/marketplace/components/verification-page';
import { AdminVerificationPage } from '../features/marketplace/components/admin-verification-page';
import { AdminOverviewPage } from '../features/marketplace/components/admin-overview-page';
import { CreatePostPage } from '../features/posts/components/create-post-page';
import { PostDetailPage } from '../features/posts/components/post-detail-page';
import {
  createAuthMockAdapter,
  MOCK_APPROVED_EMAIL,
  MOCK_EMAIL,
  MOCK_PASSWORD,
  MOCK_OTP_CODE,
} from '../features/auth/mock-adapter';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), pathname: '/' }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  usePathname: () => navigation.pathname,
}));

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  navigation.push.mockReset();
  navigation.replace.mockReset();
  navigation.pathname = '/';
});

describe('CMP-39 post creation and detail', () => {
  const id = 'a23ef463-1a6b-4b2d-a330-0e47edff0217';
  const title = 'Giáo trình kiểm thử';
  const date = '2026-11-21T09:00:00Z';

  beforeEach(() => {
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => 'blob:post-fixture');
        static revokeObjectURL = vi.fn();
      },
    );
  });

  async function postSession({
    status = 'APPROVED',
    failCategoriesOnce = false,
    rejectTitle = false,
  }: {
    status?: 'APPROVED' | 'PENDING';
    failCategoriesOnce?: boolean;
    rejectTitle?: boolean;
  } = {}) {
    let created: object | undefined;
    let categoryCalls = 0;
    const success = (data: unknown, status = 200, meta?: object) =>
      Response.json({ success: true, data, timestamp: date, meta }, { status });
    const transport = vi.fn(async (address: string, options?: RequestInit) => {
      const path = new URL(address).pathname;
      if (path.endsWith('/auth/login')) {
        return success({
          accessToken: 'post-test-token',
          tokenType: 'Bearer',
          expiresIn: 600,
          user: { id, displayName: 'Sinh viên test', role: 'USER', verificationStatus: status },
        });
      }
      if (path.endsWith('/categories')) {
        categoryCalls += 1;
        if (failCategoriesOnce && categoryCalls === 1) {
          return Response.json(
            { error: { code: 'SERVER_ERROR', message: 'Lỗi test' } },
            { status: 500 },
          );
        }
        return success([{ id: 'BOOKS', name: 'Giáo trình' }], 200, {
          page: 1,
          limit: 100,
          total: 1,
          totalPages: 1,
        });
      }
      if (path.endsWith('/posts') && options?.method === 'POST') {
        if (rejectTitle) {
          return Response.json(
            {
              error: {
                code: 'VALIDATION_FAILED',
                message: 'Sai dữ liệu',
                details: [{ field: 'title', message: 'Hãy đổi tiêu đề.' }],
              },
            },
            { status: 400 },
          );
        }
        const body = options.body as FormData;
        const postType = body.get('postType');
        created = {
          id,
          postType,
          title: body.get('title'),
          categoryId: body.get('categoryId'),
          description: body.get('description'),
          province: body.get('province'),
          status: 'ACTIVE',
          createdAt: date,
          images: [],
          ...(postType === 'SELL'
            ? {
                sellDetail: {
                  price: Number(body.get('price')),
                  condition: body.get('condition'),
                  allowPhoneReveal: false,
                },
              }
            : {
                buyRequestDetail: {
                  budgetMin: Number(body.get('budgetMin')),
                  budgetMax: Number(body.get('budgetMax')),
                },
              }),
        };
        return success(created, 201);
      }
      if (path.endsWith(`/posts/${id}`) && created) return success(created);
      return Response.json(
        { error: { code: 'POST_NOT_FOUND', message: 'Không tìm thấy' } },
        { status: 404 },
      );
    });
    const client = createAuthApi('live', transport);
    await client.login({ email: 'post-test@example.edu.vn', password: 'fixture-only' });
    return { client, transport };
  }

  async function fillCommonFields() {
    await screen.findByRole('option', { name: 'Giáo trình' });
    fireEvent.change(screen.getByLabelText('Tiêu đề'), { target: { value: title } });
    fireEvent.change(screen.getByLabelText('Danh mục'), { target: { value: 'BOOKS' } });
    fireEvent.click(screen.getByRole('button', { name: /Tỉnh \/ Thành phố/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Hồ Chí Minh' }));
    fireEvent.change(screen.getByLabelText('Mô tả'), {
      target: { value: 'Dữ liệu đăng tin test.' },
    });
  }

  it('keeps the post form and detail requests inaccessible to a pending student', async () => {
    const { client, transport } = await postSession({ status: 'PENDING' });
    const matches = vi.spyOn(client, 'getPostMatches');
    const view = render(<CreatePostPage client={client} />);
    expect(screen.getByText('Cần xác thực sinh viên')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Đăng tin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Đăng tin bán' })).not.toBeInTheDocument();
    view.rerender(<PostDetailPage id={id} client={client} />);
    expect(screen.getByText(/Chỉ sinh viên đã được xác thực/)).toBeInTheDocument();
    expect(matches).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('allows retry when loading real categories fails', async () => {
    const { client } = await postSession({ failCategoriesOnce: true });
    render(<CreatePostPage client={client} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể tải danh mục');
    expect(screen.getByRole('button', { name: 'Đăng tin bán' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại danh mục' }));
    expect(await screen.findByRole('option', { name: 'Giáo trình' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đăng tin bán' })).toBeEnabled();
  });

  it('shows inline required errors before any submission and clears them as fields are filled', async () => {
    const { client } = await postSession();
    render(<CreatePostPage client={client} />);
    await screen.findByRole('option', { name: 'Giáo trình' });

    const titleInput = screen.getByLabelText('Tiêu đề');
    expect(titleInput).toHaveAttribute('aria-invalid', 'false');
    fireEvent.blur(titleInput);
    expect(titleInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Nhập tiêu đề tin đăng.')).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Kiểm tra lại thông tin' }),
    ).not.toBeInTheDocument();

    fireEvent.change(titleInput, { target: { value: 'Giáo trình còn tốt' } });
    expect(titleInput).toHaveAttribute('aria-invalid', 'false');
    fireEvent.change(titleInput, { target: { value: '' } });
    expect(titleInput).toHaveAttribute('aria-invalid', 'true');

    const images = screen.getByLabelText('Chọn ảnh');
    const photo = new File(['fixture'], 'book.png', { type: 'image/png' });
    fireEvent.change(images, { target: { files: [photo] } });
    fireEvent.click(screen.getByRole('button', { name: 'Bỏ ảnh book.png' }));
    expect(images).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Thêm ít nhất một ảnh sản phẩm.')).toBeInTheDocument();
  });

  it('lists the 34 localities in priority order, searches without accents and accepts keyboard selection', async () => {
    const { client, transport } = await postSession();
    render(<CreatePostPage client={client} />);
    await screen.findByRole('option', { name: 'Giáo trình' });

    const chooser = screen.getByRole('button', { name: /Tỉnh \/ Thành phố/ });
    fireEvent.keyDown(chooser, { key: 'ArrowDown' });
    const popup = within(screen.getByRole('dialog', { name: 'Chọn tỉnh hoặc thành phố' }));
    const search = popup.getByRole('combobox', { name: 'Tìm tỉnh hoặc thành phố' });
    expect(search).toHaveFocus();
    const options = popup.getAllByRole('option').map((option) => option.textContent ?? '');
    expect(options).toHaveLength(34);
    expect(options.slice(0, 3)).toEqual(['Hồ Chí Minh', 'Hà Nội', 'Đà Nẵng']);
    expect(options.slice(3)).toEqual([...options.slice(3)].sort(new Intl.Collator('vi').compare));

    fireEvent.keyDown(search, { key: 'Escape' });
    expect(chooser).toHaveFocus();
    expect(chooser).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Chọn tỉnh hoặc thành phố.')).toBeInTheDocument();

    fireEvent.click(chooser);
    const reopenedPopup = within(screen.getByRole('dialog', { name: 'Chọn tỉnh hoặc thành phố' }));
    const reopened = reopenedPopup.getByRole('combobox', { name: 'Tìm tỉnh hoặc thành phố' });
    fireEvent.change(reopened, { target: { value: 'khong tim thay' } });
    expect(screen.getByText('Không tìm thấy địa phương phù hợp.')).toBeInTheDocument();
    fireEvent.change(reopened, { target: { value: 'tuyen quang' } });
    expect(reopenedPopup.getAllByRole('option')).toHaveLength(1);
    expect(reopenedPopup.getByRole('option', { name: 'Tuyên Quang' })).toBeInTheDocument();
    fireEvent.keyDown(reopened, { key: 'Enter' });
    expect(chooser).toHaveTextContent('Tuyên Quang');
    expect(chooser).toHaveAttribute('aria-invalid', 'false');
    expect(chooser).toHaveFocus();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(transport.mock.calls.some(([url]) => new URL(url).pathname.endsWith('/posts'))).toBe(
      false,
    );
  });

  it('requires an image for a SELL post, then shows a link to the created post', async () => {
    const { client, transport } = await postSession();
    render(<CreatePostPage client={client} />);
    await fillCommonFields();
    const price = screen.getByLabelText('Giá bán (₫)');
    fireEvent.change(price, { target: { value: '120000' } });
    expect(price).toHaveValue('120.000');
    fireEvent.change(screen.getByLabelText('Tình trạng sản phẩm'), {
      target: { value: 'Còn tốt' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng tin bán' }));
    expect(screen.getByRole('alert')).toHaveFocus();
    expect(screen.getByRole('alert')).toHaveTextContent('Thêm ít nhất một ảnh');
    expect(
      transport.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/posts')),
    ).toHaveLength(0);

    const photo = new File(['fixture'], 'book.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Chọn ảnh'), { target: { files: [photo] } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng tin bán' }));
    expect(await screen.findByRole('heading', { name: 'Đã đăng tin' })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Xem tin vừa đăng' })).toHaveAttribute(
      'href',
      `/posts/${id}`,
    );
    expect(screen.queryByRole('button', { name: 'Đăng tin bán' })).not.toBeInTheDocument();
    const saleRequest = transport.mock.calls.find(([url]) =>
      new URL(url).pathname.endsWith('/posts'),
    );
    expect((saleRequest?.[1]?.body as FormData).get('price')).toBe('120000');
    expect((saleRequest?.[1]?.body as FormData).get('province')).toBe('Hồ Chí Minh');
  });

  it('validates BUY_REQUEST budgets and loads the resulting post without requiring an image', async () => {
    const { client, transport } = await postSession();
    const view = render(<CreatePostPage client={client} />);
    await fillCommonFields();
    fireEvent.click(screen.getByRole('radio', { name: /Tìm mua/ }));
    expect(screen.queryByLabelText('Giá bán (₫)')).not.toBeInTheDocument();
    const minimum = screen.getByLabelText('Ngân sách từ (₫)');
    const maximum = screen.getByLabelText('Ngân sách đến (₫)');
    fireEvent.change(minimum, { target: { value: '100000' } });
    expect(minimum).toHaveValue('100.000');
    fireEvent.change(screen.getByLabelText('Ngân sách đến (₫)'), { target: { value: '90000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng tin tìm mua' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Mức ngân sách đến phải bằng hoặc cao hơn');

    fireEvent.change(maximum, { target: { value: '1.500.000,50' } });
    expect(maximum).toHaveValue('1.500.000,50');
    fireEvent.click(screen.getByRole('button', { name: 'Đăng tin tìm mua' }));
    await screen.findByRole('heading', { name: 'Đã đăng tin' });
    const buyRequest = transport.mock.calls.find(([url]) =>
      new URL(url).pathname.endsWith('/posts'),
    );
    expect((buyRequest?.[1]?.body as FormData).get('budgetMin')).toBe('100000');
    expect((buyRequest?.[1]?.body as FormData).get('budgetMax')).toBe('1500000.5');
    view.rerender(<PostDetailPage id={id} client={client} />);
    expect(await screen.findByRole('heading', { name: title })).toBeInTheDocument();
    expect(within(screen.getByRole('main')).getByText('Tin tìm mua')).toBeInTheDocument();
    expect(screen.getByText('Khoảng ngân sách')).toBeInTheDocument();
    expect(
      transport.mock.calls.filter(([url, init]) => url.endsWith(id) && init?.method === 'GET'),
    ).toHaveLength(1);
  });

  it('preserves the draft and links API validation errors to the affected field', async () => {
    const { client } = await postSession({ rejectTitle: true });
    render(<CreatePostPage client={client} />);
    await fillCommonFields();
    fireEvent.click(screen.getByRole('radio', { name: /Tìm mua/ }));
    fireEvent.change(screen.getByLabelText('Ngân sách từ (₫)'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('Ngân sách đến (₫)'), { target: { value: '150000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng tin tìm mua' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Hãy đổi tiêu đề.');
    expect(screen.getByLabelText('Tiêu đề')).toHaveValue(title);
    expect(screen.getByLabelText('Tiêu đề')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('link', { name: 'Hãy đổi tiêu đề.' })).toHaveAttribute(
      'href',
      '#title',
    );
  });
});

describe('Frontend App Bootstrap & Envelope Integration Tests', () => {
  const mockHealthyEnvelope = {
    success: true,
    data: {
      status: 'ok',
      timestamp: '2026-11-03T06:00:00.000Z',
      uptime: 42.5,
      environment: 'test',
      database: {
        status: 'connected' as const,
        latencyMs: 12,
        version: 'PostgreSQL 17.11',
      },
    },
    timestamp: '2026-11-03T06:00:00.000Z',
  };

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => mockHealthyEnvelope,
      }),
    );
  });

  it('renders application title and header correctly', async () => {
    render(<App />);
    expect(screen.getByText('Campus Marketplace')).toBeInTheDocument();
    expect(screen.getByText(/Nền tảng mua bán & tìm kiếm đồ dùng sinh viên/i)).toBeInTheDocument();
    expect(screen.getByText(/Phase 0: Bootstrap Sẵn sàng/i)).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Backend NestJS đang phản hồi bình thường/i)).toBeInTheDocument();
    });
  });

  it('renders status cards for Monorepo components with unwrapped database status', async () => {
    render(<App />);
    expect(screen.getByText('Frontend Application')).toBeInTheDocument();
    expect(screen.getByText('Database Foundation')).toBeInTheDocument();
    expect(screen.getByText('API Contract (OpenAPI 3.x)')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText(/Backend NestJS đang phản hồi bình thường/i)).toBeInTheDocument();
      // Verifies unwrapped database status is displayed
      expect(screen.getByText('connected')).toBeInTheDocument();
    });
  });

  describe('Regression Test: Envelope Unwrapping & Error Handling', () => {
    it('automatically unwraps { success, data, timestamp } envelope in api.getHealth()', async () => {
      const data = await api.getHealth();
      expect(data).toBeDefined();
      expect(data.status).toBe('ok');
      expect(data.database.status).toBe('connected');
      expect(data.database.version).toBe('PostgreSQL 17.11');
      // Must not contain the envelope keys directly
      expect((data as unknown as Record<string, unknown>).data).toBeUndefined();
    });

    it('returns the raw envelope via api.getRawHealth() when requested', async () => {
      const envelope = await api.getRawHealth();
      expect(envelope.success).toBe(true);
      expect(envelope.data.status).toBe('ok');
      expect(envelope.timestamp).toBe('2026-11-03T06:00:00.000Z');
    });

    it('handles ApiError envelope when backend returns HTTP error status', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 403,
          statusText: 'Forbidden',
          json: async () => ({
            error: {
              code: 'FORBIDDEN',
              message: 'Tài khoản chưa được duyệt thẻ sinh viên',
            },
            requestId: 'req-app-403',
          }),
        }),
      );

      await expect(api.getHealth()).rejects.toThrow(ApiError);
      try {
        await api.getHealth();
      } catch (err: unknown) {
        const apiErr = err as ApiError;
        expect(apiErr.status).toBe(403);
        expect(apiErr.code).toBe('FORBIDDEN');
        expect(apiErr.message).toBe('Tài khoản chưa được duyệt thẻ sinh viên');
      }
    });
  });
});

describe('CMP-29 registration and login UI', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
  });
  function mockClient() {
    return createAuthApi('mock', createAuthMockAdapter({ delayMs: 0 }));
  }
  async function beginOtp(client: AuthApi = mockClient()) {
    render(<RegisterForm client={client} />);
    fireEvent.change(screen.getByLabelText('Email trường'), {
      target: { value: 'banmoi@ptit.edu.vn' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    await screen.findByLabelText('Mã OTP');
    return client;
  }
  async function verifyOtp(client?: AuthApi) {
    const active = await beginOtp(client);
    fireEvent.change(screen.getByLabelText('Mã OTP'), { target: { value: MOCK_OTP_CODE } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác thực OTP' }));
    await screen.findByLabelText('Mật khẩu', { exact: true });
    return active;
  }
  it('does not open passwords for an invalid school email', () => {
    const client = mockClient();
    const request = vi.spyOn(client, 'requestOtp');
    render(<RegisterForm client={client} />);
    expect(screen.getByLabelText('Email trường').closest('form')).toHaveAttribute('method', 'post');
    fireEvent.change(screen.getByLabelText('Email trường'), {
      target: { value: 'student@gmail.com' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    expect(
      screen.getByText('Vui lòng sử dụng email trường có tên miền .edu.vn.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });
  it('shows loading and keeps the password step closed while waiting for OTP delivery', async () => {
    const client = mockClient();
    let complete!: (value: { success: boolean; message: string }) => void;
    vi.spyOn(client, 'requestOtp').mockImplementation(
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    render(<RegisterForm client={client} />);
    fireEvent.change(screen.getByLabelText('Email trường'), {
      target: { value: 'student@ptit.edu.vn' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    expect(screen.getByRole('button', { name: 'Đang xử lý…' })).toBeDisabled();
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
    await act(async () => complete({ success: true, message: 'Đã tiếp nhận yêu cầu.' }));
    expect(screen.getByLabelText('Mã OTP')).toBeInTheDocument();
  });
  it('rejects wrong OTP and never opens the password step', async () => {
    await beginOtp();
    fireEvent.change(screen.getByLabelText('Mã OTP'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác thực OTP' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Mã xác thực chưa đúng');
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
  });
  it('handles expired OTP without advancing', async () => {
    let clock = Date.now();
    const client = createAuthApi(
      'mock',
      createAuthMockAdapter({ delayMs: 0, now: () => clock, otpLifetimeMs: 1000 }),
    );
    await beginOtp(client);
    clock += 2000;
    fireEvent.change(screen.getByLabelText('Mã OTP'), { target: { value: MOCK_OTP_CODE } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác thực OTP' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('đã hết hạn');
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
  });
  it('resends OTP, clears the old input, and handles throttling', async () => {
    let clock = Date.now();
    const client = createAuthApi('mock', createAuthMockAdapter({ delayMs: 0, now: () => clock }));
    const resend = vi.spyOn(client, 'requestOtp');
    await beginOtp(client);
    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại mã' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('quá nhiều lần');
    fireEvent.change(screen.getByLabelText('Mã OTP'), { target: { value: '000000' } });
    clock += 31_000;
    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại mã' }));
    await waitFor(() => expect(screen.getByLabelText('Mã OTP')).toHaveValue(''));
    expect(resend).toHaveBeenCalledTimes(3);
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
  });
  it('CMP-35 requires a new OTP after attempts are exceeded before opening passwords', async () => {
    const success = (data: unknown) =>
      new Response(JSON.stringify({ success: true, data, timestamp: new Date().toISOString() }));
    const attemptsExceeded = () =>
      new Response(
        JSON.stringify({
          error: { code: 'OTP_ATTEMPTS_EXCEEDED', message: 'OTP request rejected' },
        }),
        { status: 429 },
      );
    const transport = vi
      .fn()
      .mockResolvedValueOnce(success({ success: true, message: 'Đã tiếp nhận yêu cầu.' }))
      .mockResolvedValueOnce(attemptsExceeded())
      .mockResolvedValueOnce(attemptsExceeded())
      .mockResolvedValueOnce(success({ success: true, message: 'Đã tiếp nhận yêu cầu mã mới.' }))
      .mockResolvedValueOnce(success({ otpTicket: 'cmp35-test-ticket', expiresIn: 600 }));
    const client = createAuthApi('live', transport);
    const register = vi.spyOn(client, 'register');
    await beginOtp(client);

    for (const code of ['000000', MOCK_OTP_CODE]) {
      fireEvent.change(screen.getByLabelText('Mã OTP'), { target: { value: code } });
      fireEvent.click(screen.getByRole('button', { name: 'Xác thực OTP' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(
        'Bạn đã nhập sai OTP quá số lần cho phép. Vui lòng yêu cầu mã mới',
      );
      await waitFor(() =>
        expect(screen.getByRole('button', { name: 'Xác thực OTP' })).toBeEnabled(),
      );
      expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
      expect(register).not.toHaveBeenCalled();
    }

    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại mã' }));
    await waitFor(() => expect(screen.getByLabelText('Mã OTP')).toHaveValue(''));
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mã OTP'), { target: { value: '654321' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác thực OTP' }));
    expect(await screen.findByLabelText('Mật khẩu', { exact: true })).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledTimes(5);
  });
  it('CMP-35 asks users to wait when resending is rate limited and keeps passwords closed', async () => {
    const transport = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            success: true,
            data: { success: true, message: 'Đã tiếp nhận yêu cầu.' },
            timestamp: new Date().toISOString(),
          }),
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { code: 'OTP_RATE_LIMITED', message: 'OTP request rejected' } }),
          { status: 429 },
        ),
      );
    const client = createAuthApi('live', transport);
    const register = vi.spyOn(client, 'register');
    await beginOtp(client);

    fireEvent.click(screen.getByRole('button', { name: 'Gửi lại mã' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bạn đã yêu cầu mã OTP quá nhiều lần. Vui lòng chờ trước khi gửi lại mã.',
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent('nhập sai OTP');
    expect(screen.getByLabelText('Mã OTP')).toBeInTheDocument();
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
    expect(transport).toHaveBeenCalledTimes(2);
  });
  it('clears verified state when changing email', async () => {
    const client = await verifyOtp();
    const register = vi.spyOn(client, 'register');
    fireEvent.change(screen.getByLabelText('Mật khẩu', { exact: true }), {
      target: { value: 'Sample123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Đổi email' }));
    expect(screen.getByLabelText('Email trường')).toBeInTheDocument();
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
  });
  it('validates password confirmation and sends only contract fields after verification', async () => {
    const client = await verifyOtp();
    const register = vi.spyOn(client, 'register');
    fireEvent.change(screen.getByLabelText('Tên hiển thị'), {
      target: { value: '  Sinh viên mới  ' },
    });
    fireEvent.change(screen.getByLabelText('Mật khẩu', { exact: true }), {
      target: { value: 'Sample123!' },
    });
    fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu'), {
      target: { value: 'different' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    expect(screen.getByText('Mật khẩu xác nhận chưa khớp.')).toBeInTheDocument();
    expect(register).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Xác nhận mật khẩu'), {
      target: { value: 'Sample123!' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    await screen.findByRole('heading', { name: 'Tạo tài khoản thành công!' });
    const body = register.mock.calls[0][0];
    expect(Object.keys(body).sort()).toEqual(['displayName', 'otpTicket', 'password']);
    expect(body.displayName).toBe('Sinh viên mới');
    expect(screen.getByText(/Tài khoản đang ở trạng thái chờ xác thực/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Hoàn thiện hồ sơ sinh viên' })).toHaveAttribute(
      'href',
      '/verification',
    );
    expect(navigation.replace).toHaveBeenCalledWith('/verification');
  });
  it('returns to OTP and removes passwords when the verification ticket expires', async () => {
    vi.useFakeTimers();
    const client = createAuthApi('live');
    vi.spyOn(client, 'requestOtp').mockResolvedValue({ success: true, message: 'Đã tiếp nhận.' });
    vi.spyOn(client, 'verifyOtp').mockResolvedValue({
      otpTicket: 'short-lived-ticket',
      expiresIn: 1,
    });
    const register = vi.spyOn(client, 'register');
    render(<RegisterForm client={client} />);
    fireEvent.change(screen.getByLabelText('Email trường'), {
      target: { value: 'student@ptit.edu.vn' },
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    });
    fireEvent.change(screen.getByLabelText('Mã OTP'), { target: { value: MOCK_OTP_CODE } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Xác thực OTP' }));
    });
    expect(screen.getByLabelText('Mật khẩu', { exact: true })).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1100);
    });
    expect(screen.queryByLabelText('Mật khẩu', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Phiên xác thực đã hết hạn');
    expect(register).not.toHaveBeenCalled();
  });
  it('shows network failure and allows retry without falling back to mock', async () => {
    const transport = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    render(<RegisterForm client={createAuthApi('live', transport)} />);
    fireEvent.change(screen.getByLabelText('Email trường'), {
      target: { value: 'student@ptit.edu.vn' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể kết nối');
    expect(screen.getByRole('button', { name: 'Gửi mã xác thực' })).toBeEnabled();
    expect(screen.queryByLabelText('Chế độ mô phỏng')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Mã OTP')).not.toBeInTheDocument();
  });
  it('handles duplicate registration while retaining a link to login', async () => {
    const client = createAuthApi('mock', createAuthMockAdapter({ delayMs: 0 }));
    render(<RegisterForm client={client} />);
    fireEvent.change(screen.getByLabelText('Email trường'), { target: { value: MOCK_EMAIL } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi mã xác thực' }));
    fireEvent.change(await screen.findByLabelText('Mã OTP'), { target: { value: MOCK_OTP_CODE } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác thực OTP' }));
    await screen.findByLabelText('Tên hiển thị');
    fireEvent.change(screen.getByLabelText('Tên hiển thị'), { target: { value: 'Duplicate' } });
    for (const label of ['Mật khẩu', 'Xác nhận mật khẩu'])
      fireEvent.change(screen.getByLabelText(label, { exact: true }), {
        target: { value: MOCK_PASSWORD },
      });
    fireEvent.click(screen.getByRole('button', { name: 'Tạo tài khoản' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email đã có tài khoản');
    expect(screen.getByRole('link', { name: 'Đăng nhập' })).toHaveAttribute('href', '/login');
  });
  it('validates empty login and toggles password visibility', () => {
    const client = mockClient();
    const login = vi.spyOn(client, 'login');
    render(<LoginForm client={client} />);
    expect(screen.getByLabelText('Mật khẩu').closest('form')).toHaveAttribute('method', 'post');
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(screen.getByText('Vui lòng nhập mật khẩu.')).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Hiện mật khẩu' }));
    expect(screen.getByLabelText('Mật khẩu')).toHaveAttribute('type', 'text');
    expect(screen.getByRole('link', { name: 'Đăng ký ngay' })).toHaveAttribute('href', '/register');
  });
  it('handles invalid login then allows successful retry with a PENDING account', async () => {
    render(<LoginForm client={mockClient()} />);
    fireEvent.change(screen.getByLabelText('Email trường'), { target: { value: MOCK_EMAIL } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: 'wrong-password' } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email hoặc mật khẩu chưa đúng');
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: MOCK_PASSWORD } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    expect(await screen.findByText('Bạn đã đăng nhập thành công.')).toBeInTheDocument();
    expect(screen.getByText(/Tài khoản đang ở trạng thái chờ xác thực/)).toBeInTheDocument();
    expect(navigation.replace).toHaveBeenCalledWith('/');
  });
});

describe('Post-authentication home and student verification', () => {
  beforeEach(() => {
    vi.stubGlobal('crypto', webcrypto);
  });
  async function signedIn(options: Parameters<typeof createAuthMockAdapter>[0] = {}) {
    const client = createAuthApi('mock', createAuthMockAdapter({ delayMs: 0, ...options }));
    await client.login({ email: MOCK_EMAIL, password: MOCK_PASSWORD });
    return client;
  }
  it('redirects unauthenticated visitors without fetching protected data', async () => {
    const client = createAuthApi('live');
    const feed = vi.spyOn(client, 'getFeed');
    render(<MarketplaceHome client={client} />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/login'));
    expect(feed).not.toHaveBeenCalled();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
  it.each([
    { state: 'before evidence submission', submittedAt: undefined },
    { state: 'while evidence is awaiting review', submittedAt: '2026-11-19T01:00:00.000Z' },
  ])('shows the banner and limited feed for PENDING users $state', async ({ submittedAt }) => {
    const client = await signedIn();
    vi.spyOn(client, 'getVerification').mockResolvedValueOnce({ status: 'PENDING', submittedAt });
    render(<MarketplaceHome client={client} />);
    expect(await screen.findByText('Giáo trình Java còn mới')).toBeInTheDocument();
    expect(screen.getAllByRole('article')).toHaveLength(6);

    const banner = screen.getByRole('region', { name: /Đồ cũ, giá trị mới/ });
    expect(within(banner).getByRole('link', { name: 'Hồ sơ xác thực' })).toHaveAttribute(
      'href',
      '/verification',
    );
    expect(within(banner).getByRole('link', { name: 'Xem tin mới' })).toHaveAttribute(
      'href',
      '#feed-title',
    );
    expect(within(banner).queryByRole('link', { name: 'Đăng tin' })).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Tài khoản đang chờ xác thực sinh viên' }),
    ).toBeInTheDocument();
    for (const name of ['Tìm kiếm', 'Lọc sản phẩm', 'Đăng tin', 'Nhắn tin'])
      expect(screen.getByRole('button', { name: `${name} · Chưa mở khóa` })).toBeDisabled();
    expect(document.querySelector('article a')).toBeNull();
    expect(screen.getByRole('link', { name: /Hoàn thiện hồ sơ/ })).toHaveAttribute(
      'href',
      '/verification',
    );
    expect(screen.getByLabelText('Chế độ mô phỏng')).toBeInTheDocument();
    expect(navigation.replace).not.toHaveBeenCalledWith('/login');
  });
  it.each([
    { role: 'USER', verificationStatus: 'APPROVED' },
    { role: 'ADMIN', verificationStatus: 'PENDING' },
  ] as const)(
    'links feed cards to details for $role ($verificationStatus)',
    async ({ role, verificationStatus }) => {
      const client = await signedIn({ seedVerificationStatus: verificationStatus });
      if (role === 'ADMIN') {
        const session = client.getSession()!;
        vi.spyOn(client, 'getSession').mockReturnValue({
          ...session,
          user: { ...session.user, role },
        });
      }

      render(<MarketplaceHome client={client} />);
      expect(await screen.findByRole('link', { name: 'Giáo trình Java còn mới' })).toHaveAttribute(
        'href',
        '/posts/a23ef463-1a6b-4b2d-a330-0e47edff0210',
      );
    },
  );
  it('keeps the title and post type visible when a feed thumbnail fails', async () => {
    const client = await signedIn({
      feedItems: [
        {
          id: 'a23ef463-1a6b-4b2d-a330-0e47edff0210',
          title: 'Cần tìm đèn bàn học',
          postType: 'BUY_REQUEST',
          thumbnailUrl: 'https://example.test/lamp.png',
          createdAt: '2026-11-19T01:00:00.000Z',
        },
      ],
    });
    render(<MarketplaceHome client={client} />);
    const card = within(await screen.findByRole('article'));
    fireEvent.error(card.getByAltText(''));
    expect(card.getByText('Chưa có ảnh')).toBeInTheDocument();
    expect(card.getByText('Tìm mua')).toBeInTheDocument();
    expect(card.getByRole('heading', { name: 'Cần tìm đèn bàn học' })).toBeInTheDocument();
    expect(card.queryByRole('link')).not.toBeInTheDocument();
  });
  it('shows the empty feed state', async () => {
    render(<MarketplaceHome client={await signedIn({ feedItems: [] })} />);
    expect(await screen.findByText('Chưa có tin đăng nào')).toBeInTheDocument();
  });
  it('shows the shared header and opens an approved search result', async () => {
    const client = createAuthApi('mock', createAuthMockAdapter({ delayMs: 0 }));
    await client.login({ email: MOCK_APPROVED_EMAIL, password: MOCK_PASSWORD });
    render(<MarketplaceSearch query={{ q: 'Java', type: 'SELL' }} client={client} />);
    const header = screen.getByRole('banner');
    expect(within(header).getByRole('searchbox', { name: 'Tìm tin đăng' })).toHaveValue('Java');
    expect(within(header).getByRole('button', { name: 'Tin nhắn' })).toBeEnabled();
    expect(within(header).getByRole('link', { name: 'Thông báo' })).toHaveAttribute('href', '/notifications');
    expect(within(header).getByRole('link', { name: 'Đồ đang bán' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    fireEvent.change(within(header).getByRole('searchbox', { name: 'Tìm tin đăng' }), {
      target: { value: 'Kệ sách' },
    });
    fireEvent.submit(within(header).getByRole('search'));
    expect(navigation.push).toHaveBeenCalledWith(
      `/search?${new URLSearchParams({ q: 'Kệ sách' })}`,
    );
    const results = within(screen.getByRole('region', { name: 'Danh sách kết quả' }));
    const result = await results.findByRole('link', { name: 'Giáo trình Java còn mới' });
    expect(result).toHaveAttribute('href', '/posts/a23ef463-1a6b-4b2d-a330-0e47edff0210');
    expect(results.queryByText('Bàn học gấp gọn cho phòng trọ')).not.toBeInTheDocument();
    await expect(
      client.getPostDetail('a23ef463-1a6b-4b2d-a330-0e47edff0210'),
    ).resolves.toMatchObject({ title: 'Giáo trình Java còn mới' });
  });
  it('preserves the search category when categories finish loading and submits the current selection', async () => {
    const client = createAuthApi('mock', createAuthMockAdapter({ delayMs: 0 }));
    await client.login({ email: MOCK_APPROVED_EMAIL, password: MOCK_PASSWORD });
    type Categories = Awaited<ReturnType<AuthApi['listMarketplaceCategories']>>;
    let resolveCategories!: (value: Categories) => void;
    const categories = new Promise<Categories>((resolve) => { resolveCategories = resolve; });
    const listCategories = vi.spyOn(client, 'listMarketplaceCategories').mockReturnValueOnce(categories);

    render(<MarketplaceSearch query={{ q: 'Java', type: 'SELL', categoryId: 'BOOKS' }} client={client} />);
    const category = screen.getByRole('combobox', { name: 'Danh mục' });
    expect(category).toHaveValue('BOOKS');
    await waitFor(() => expect(listCategories).toHaveBeenCalledOnce());

    await act(async () => {
      resolveCategories([
        { id: 'BOOKS', name: 'Giáo trình' },
        { id: 'FURNITURE', name: 'Nội thất' },
      ]);
      await categories;
    });
    expect(category).toHaveValue('BOOKS');
    expect(category).toHaveDisplayValue('Giáo trình');

    const form = category.closest('form')!;
    fireEvent.submit(form);
    expect(navigation.push).toHaveBeenLastCalledWith(
      `/search?${new URLSearchParams({ q: 'Java', type: 'SELL', categoryId: 'BOOKS' })}`,
    );

    fireEvent.change(category, { target: { value: 'FURNITURE' } });
    fireEvent.submit(form);
    expect(navigation.push).toHaveBeenLastCalledWith(
      `/search?${new URLSearchParams({ q: 'Java', type: 'SELL', categoryId: 'FURNITURE' })}`,
    );

    fireEvent.change(category, { target: { value: '' } });
    fireEvent.submit(form);
    expect(navigation.push).toHaveBeenLastCalledWith(
      `/search?${new URLSearchParams({ q: 'Java', type: 'SELL' })}`,
    );
  });
  it('CMP-15 opens recent conversations from the shared header and dismisses the picker', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    render(<MarketplaceSearch query={{}} client={client} />);
    const header = within(screen.getByRole('banner'));
    const trigger = header.getByRole('button', { name: 'Tin nhắn' });
    const panel = () => header.getByRole('region', { name: 'Hội thoại gần đây' });
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);
    expect(trigger).toHaveAttribute('aria-expanded', 'true');
    expect(panel()).toHaveAttribute('id', trigger.getAttribute('aria-controls'));
    const conversation = within(panel()).getByRole('link', { name: /Thảo Linh.*thư viện/ });
    expect(conversation).toHaveAttribute('href', '/messages?conversation=demo-textbook');
    conversation.focus();
    fireEvent.keyDown(conversation, { key: 'Escape' });
    expect(header.queryByRole('region', { name: 'Hội thoại gần đây' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();

    fireEvent.click(trigger);
    fireEvent.pointerDown(header.getByRole('searchbox', { name: 'Tìm tin đăng' }));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);
    const all = within(panel()).getByRole('link', { name: 'Xem tất cả' });
    expect(all).toHaveAttribute('href', '/messages');
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(all);
    expect(trigger).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(trigger);
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(within(panel()).getByRole('link', { name: /Thảo Linh/ }));
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  it('keeps the same chat and draft when moving from a desktop popup to the inbox', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const { rerender } = render(
      <ChatOverlayProvider client={client}>
        <MarketplaceHome client={client} />
      </ChatOverlayProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tin nhắn' }));
    const recent = within(screen.getByRole('region', { name: 'Hội thoại gần đây' }));
    fireEvent.click(recent.getByRole('link', { name: /Quang Huy/ }));
    const quickChat = () =>
      within(screen.getByRole('complementary', { name: 'Trò chuyện nhanh với Quang Huy' }));
    const composer = () => quickChat().getByRole('textbox', { name: 'Tin nhắn của bạn' });
    fireEvent.change(composer(), { target: { value: 'Tin gửi từ cửa sổ nhỏ' } });
    fireEvent.click(quickChat().getByRole('button', { name: 'Gửi' }));
    fireEvent.change(composer(), { target: { value: 'Bản nháp khi mở rộng' } });
    const attachment = new File(['Tệp nháp'], 'tep-nhap.txt', { type: 'text/plain' });
    fireEvent.change(quickChat().getByLabelText('Chọn tệp đính kèm'), { target: { files: [attachment] } });

    fireEvent.click(quickChat().getByRole('button', { name: 'Thu gọn cửa sổ chat' }));
    expect(quickChat().queryByRole('log')).not.toBeInTheDocument();
    fireEvent.click(quickChat().getByRole('button', { name: 'Tiếp tục chat với Quang Huy' }));
    expect(composer()).toHaveValue('Bản nháp khi mở rộng');

    navigation.pathname = '/search';
    rerender(
      <ChatOverlayProvider client={client}>
        <MarketplaceSearch client={client} query={{}} />
      </ChatOverlayProvider>,
    );
    expect(composer()).toHaveValue('Bản nháp khi mở rộng');
    const expand = quickChat().getByRole('link', { name: 'Mở rộng trong hộp thư' });
    expect(expand).toHaveAttribute('href', '/messages?conversation=demo-laptop');
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(expand);

    navigation.pathname = '/messages';
    rerender(
      <ChatOverlayProvider client={client}>
        <ChatPage client={client} conversationId="demo-laptop" />
      </ChatOverlayProvider>,
    );
    expect(
      screen.queryByRole('complementary', { name: 'Trò chuyện nhanh với Quang Huy' }),
    ).not.toBeInTheDocument();
    expect(within(screen.getByRole('log')).getByText('Tin gửi từ cửa sổ nhỏ')).toBeInTheDocument();
    const inboxComposer = screen.getByRole('textbox', { name: 'Tin nhắn của bạn' });
    expect(inboxComposer).toHaveValue('Bản nháp khi mở rộng');
    const filePreview = within(screen.getByRole('group', { name: 'Tệp chờ gửi' }));
    expect(filePreview.getByText('tep-nhap.txt')).toBeInTheDocument();
    fireEvent.click(filePreview.getByRole('button', { name: 'Bỏ tệp' }));
    fireEvent.change(inboxComposer, { target: { value: '' } });
  });

  it('opens a desktop chat from a sale and restores focus when the window closes', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })));
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const id = 'a23ef463-1a6b-4b2d-a330-0e47edff0211';
    navigation.pathname = `/posts/${id}`;
    render(
      <ChatOverlayProvider client={client}>
        <PostDetailPage client={client} id={id} />
      </ChatOverlayProvider>,
    );
    const link = await screen.findByRole('link', { name: 'Nhắn tin' });
    fireEvent.click(link);
    const popup = within(
      screen.getByRole('complementary', { name: 'Trò chuyện nhanh với Quang Huy' }),
    );
    expect(popup.getByRole('link', { name: 'Xem tin' })).toHaveAttribute('href', `/posts/${id}`);
    fireEvent.click(popup.getByRole('button', { name: 'Đóng cửa sổ chat' }));
    expect(
      screen.queryByRole('complementary', { name: 'Trò chuyện nhanh với Quang Huy' }),
    ).not.toBeInTheDocument();
    expect(link).toHaveFocus();
  });

  it('links to the full conversation from the header on a narrow screen', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    render(
      <ChatOverlayProvider client={client}>
        <MarketplaceSearch client={client} query={{}} />
      </ChatOverlayProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Tin nhắn' }));
    const recent = within(screen.getByRole('region', { name: 'Hội thoại gần đây' }));
    const link = recent.getByRole('link', { name: /Thảo Linh/ });
    expect(link).toHaveAttribute('href', '/messages?conversation=demo-textbook');
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(link);
    expect(screen.queryByRole('complementary', { name: /Trò chuyện nhanh/ })).not.toBeInTheDocument();
  });
  it('blocks direct search for students awaiting verification', async () => {
    const client = await signedIn();
    const search = vi.spyOn(client, 'searchPosts');
    render(<MarketplaceSearch query={{ q: 'Java' }} client={client} />);
    expect(
      screen.getByRole('heading', { name: 'Tìm kiếm dành cho sinh viên đã xác thực' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('searchbox', { name: 'Tìm tin đăng' })).toBeDisabled();
    expect(search).not.toHaveBeenCalled();
  });
  it('CMP-15 opens the selected demo conversation and keeps sent messages in that conversation', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const { rerender } = render(<ChatPage client={client} />);
    const inbox = within(screen.getByRole('region', { name: 'Hội thoại' }));
    const history = () => within(screen.getByRole('log', { name: 'Lịch sử tin nhắn' }));
    expect(screen.getByRole('link', { name: 'Về Marketplace' })).toHaveAttribute('href', '/');
    expect(screen.queryByRole('searchbox', { name: 'Tìm tin đăng' })).not.toBeInTheDocument();
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
    expect(inbox.getByRole('link', { name: /Quang Huy.*ThinkPad T14/ })).toHaveAttribute(
      'href',
      '/messages?conversation=demo-laptop',
    );

    rerender(<ChatPage client={client} conversationId="demo-laptop" />);
    expect(screen.getByRole('region', { name: 'Hội thoại' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Quang Huy.*ThinkPad T14/ })).toHaveAttribute(
      'aria-current',
      'page',
    );
    expect(screen.getByRole('heading', { name: 'Quang Huy' })).toHaveFocus();
    expect(screen.getByRole('link', { name: 'Quay về danh sách hội thoại' })).toHaveAttribute(
      'href',
      '/messages',
    );
    expect(history().getByText(/Máy dùng tốt/)).toBeInTheDocument();

    const composer = screen.getByRole('textbox', { name: 'Tin nhắn của bạn' });
    expect(screen.getByRole('button', { name: 'Gửi' })).toBeDisabled();
    fireEvent.change(composer, { target: { value: '  Mình có thể xem máy chiều nay không?  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));
    expect(composer).toHaveValue('');
    expect(history().getByText('Mình có thể xem máy chiều nay không?')).toBeInTheDocument();

    rerender(<ChatPage client={client} />);
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Đăng Khoa/ })).toHaveAttribute(
      'href',
      '/messages?conversation=demo-headphones',
    );

    rerender(<ChatPage client={client} conversationId="demo-headphones" />);
    expect(history().getByText('Mình đã bán tai nghe rồi nhé.')).toBeInTheDocument();
    expect(history().queryByText(/xem máy chiều nay/)).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Tin nhắn của bạn' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Gửi' })).toBeDisabled();

    rerender(<ChatPage client={client} conversationId="demo-laptop" />);
    expect(history().getByText(/xem máy chiều nay/)).toBeInTheDocument();
  });

  it('CMP-15 falls back to the conversation list when a conversation is unavailable', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    render(<ChatPage client={client} conversationId="missing-thread" />);
    expect(screen.getByRole('status')).toHaveTextContent('Không tìm thấy hội thoại trong tab này.');
    expect(screen.getByRole('region', { name: 'Hội thoại' })).toBeInTheDocument();
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
  });

  it('CMP-15 blocks direct inbox access while verification is pending', async () => {
    render(<ChatPage client={await signedIn()} />);
    expect(screen.queryByRole('region', { name: 'Hội thoại' })).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Tin nhắn dành cho sinh viên đã xác thực' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('log')).not.toBeInTheDocument();
  });

  it('CMP-15 opens a local conversation only from an eligible sale', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const postId = 'a23ef463-1a6b-4b2d-a330-0e47edff0210';
    const post = await client.getPostDetail(postId);
    const user = client.getSession()!.user;
    const getPost = vi.spyOn(client, 'getPostDetail');
    getPost.mockResolvedValue({ ...post, owner: { id: user.id, displayName: user.displayName } });

    const ownDetail = render(<PostDetailPage client={client} id={postId} />);
    await screen.findByRole('heading', { name: post.title });
    expect(screen.queryByRole('link', { name: 'Nhắn tin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xem số điện thoại' })).not.toBeInTheDocument();
    ownDetail.unmount();

    const eligiblePost = {
      ...post,
      owner: { id: 'another-student', displayName: 'Người bán mẫu' },
    };
    getPost.mockResolvedValue({ ...eligiblePost, status: 'SOLD' });
    const soldDetail = render(<PostDetailPage client={client} id={postId} />);
    await screen.findByRole('heading', { name: post.title });
    expect(screen.queryByRole('link', { name: 'Nhắn tin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xem số điện thoại' })).not.toBeInTheDocument();
    soldDetail.unmount();

    getPost.mockResolvedValue(eligiblePost);
    const eligibleDetail = render(<PostDetailPage client={client} id={postId} />);
    const contact = await screen.findByRole('link', { name: 'Nhắn tin' });
    expect(contact).toHaveAttribute('href', `/messages?post=${postId}`);
    window.addEventListener('click', (event) => event.preventDefault(), { once: true });
    fireEvent.click(contact);
    eligibleDetail.unmount();

    getPost.mockClear();
    render(<ChatPage client={client} postId={postId} />);
    expect(screen.getByRole('region', { name: 'Người bán mẫu' })).toBeInTheDocument();
    const related = within(screen.getByRole('complementary', { name: 'Tin liên quan' }));
    expect(related.getByText(post.title)).toBeInTheDocument();
    expect(related.getByRole('link', { name: 'Xem tin' })).toHaveAttribute(
      'href',
      `/posts/${postId}`,
    );
    expect(getPost).not.toHaveBeenCalled();
  });

  it('CMP-17 requests and shows the seller phone only after the buyer clicks', async () => {
    const postId = 'a23ef463-1a6b-4b2d-a330-0e47edff0210';
    const transport = vi.fn(
      createAuthMockAdapter({ delayMs: 0, seedVerificationStatus: 'APPROVED' }),
    );
    const client = createAuthApi('mock', transport);
    const session = await client.login({ email: MOCK_EMAIL, password: MOCK_PASSWORD });
    const revealUrl = expect.stringContaining(`/posts/${postId}/reveal-phone`);
    render(<PostDetailPage client={client} id={postId} />);
    const reveal = await screen.findByRole('button', { name: 'Xem số điện thoại' });
    expect(reveal).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('0000000123')).not.toBeInTheDocument();
    expect(transport).not.toHaveBeenCalledWith(revealUrl, expect.anything());

    fireEvent.click(reveal);
    expect(screen.getByRole('button', { name: 'Đang tải…' })).toBeDisabled();
    expect(await screen.findByText('0000000123')).toBeInTheDocument();
    expect(transport).toHaveBeenCalledWith(
      revealUrl,
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ Authorization: `Bearer ${session.accessToken}` }),
      }),
    );
    expect(reveal).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Ẩn số điện thoại' }));
    expect(screen.queryByText('0000000123')).not.toBeInTheDocument();
    expect(transport.mock.calls.filter(([url]) => url.endsWith('/reveal-phone'))).toHaveLength(1);
  });

  it('CMP-17 explains when a seller allows sharing but their phone is unavailable', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    vi.spyOn(client, 'revealSellerPhone').mockResolvedValueOnce({
      phoneNumber: null,
      revealedAt: '2026-12-05T00:00:00.000Z',
    });
    render(<PostDetailPage client={client} id="a23ef463-1a6b-4b2d-a330-0e47edff0210" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Xem số điện thoại' }));
    expect(await screen.findByText('Số điện thoại không khả dụng.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ẩn số điện thoại' })).not.toBeInTheDocument();
  });

  it('CMP-17 lets the buyer retry after a failed network request', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    vi.spyOn(client, 'revealSellerPhone').mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<PostDetailPage client={client} id="a23ef463-1a6b-4b2d-a330-0e47edff0210" />);

    fireEvent.click(await screen.findByRole('button', { name: 'Xem số điện thoại' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể kết nối');
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại xem số điện thoại' }));
    expect(await screen.findByText('0000000123')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('CMP-17 leaves messaging available when the seller does not share their phone', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const reveal = vi.spyOn(client, 'revealSellerPhone');
    render(<PostDetailPage client={client} id="a23ef463-1a6b-4b2d-a330-0e47edff0211" />);
    expect(await screen.findByRole('link', { name: 'Nhắn tin' })).toBeInTheDocument();
    expect(screen.getByText('Người bán không chia sẻ số điện thoại.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Xem số điện thoại' })).not.toBeInTheDocument();
    expect(reveal).not.toHaveBeenCalled();
  });

  it('CMP-16 previews, removes and sends a local attachment alongside text', async () => {
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = vi.fn(() => 'blob:chat-attachment');
        static revokeObjectURL = revokeObjectURL;
      },
    );
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    render(<ChatPage client={client} conversationId="demo-textbook" />);

    const input = screen.getByLabelText('Chọn tệp đính kèm');
    const file = new File(['Thông tin sản phẩm'], 'thong-tin.txt', { type: 'text/plain' });
    fireEvent.change(input, { target: { files: [file] } });
    const preview = within(screen.getByRole('group', { name: 'Tệp chờ gửi' }));
    expect(preview.getByText('thong-tin.txt')).toBeInTheDocument();
    expect(preview.getByRole('link', { name: 'Xem tệp thong-tin.txt' })).toHaveAttribute(
      'href',
      'blob:chat-attachment',
    );
    fireEvent.click(preview.getByRole('button', { name: 'Bỏ tệp' }));
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:chat-attachment');
    expect(screen.getByRole('button', { name: 'Gửi' })).toBeDisabled();

    fireEvent.change(input, { target: { files: [file] } });
    fireEvent.change(screen.getByRole('textbox', { name: 'Tin nhắn của bạn' }), {
      target: { value: 'Mình gửi bạn nội dung để xem trước.' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Gửi' }));
    expect(screen.queryByRole('group', { name: 'Tệp chờ gửi' })).not.toBeInTheDocument();
    const history = within(screen.getByRole('log'));
    expect(history.getByRole('link', { name: 'Tải tệp thong-tin.txt' })).toHaveAttribute(
      'download',
      'thong-tin.txt',
    );
    expect(history.getByText('Mình gửi bạn nội dung để xem trước.')).toBeInTheDocument();
  });

  it('CMP-16 rejects large and unsupported files and hides download for expired attachments', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const { rerender } = render(<ChatPage client={client} conversationId="demo-laptop" />);
    const history = within(screen.getByRole('log'));
    expect(history.getByText('anh-ban-phim-cu.jpg')).toBeInTheDocument();
    expect(history.getByText('Tệp đã hết hạn lưu trữ')).toBeInTheDocument();
    expect(history.queryByRole('link', { name: /anh-ban-phim-cu.jpg/ })).not.toBeInTheDocument();

    const input = screen.getByLabelText('Chọn tệp đính kèm');
    const oversized = new File(['mẫu'], 'vuot-quy-dinh.pdf', { type: 'application/pdf' });
    Object.defineProperty(oversized, 'size', { value: 10 * 1024 * 1024 + 1 });
    fireEvent.change(input, { target: { files: [oversized] } });
    expect(screen.getByRole('alert')).toHaveTextContent('Tệp vượt quá 10 MB');
    expect(screen.getByRole('button', { name: 'Gửi' })).toBeDisabled();

    const unsupported = new File(['mẫu'], 'du-lieu.zip', { type: 'application/zip' });
    fireEvent.change(input, { target: { files: [unsupported] } });
    expect(screen.getByRole('alert')).toHaveTextContent('Định dạng tệp chưa được hỗ trợ');
    expect(screen.queryByRole('group', { name: 'Tệp chờ gửi' })).not.toBeInTheDocument();

    const allowedAtLimit = new File(['mẫu'], 'tai-lieu.pdf', { type: 'application/pdf' });
    Object.defineProperty(allowedAtLimit, 'size', { value: 10 * 1024 * 1024 });
    fireEvent.change(input, { target: { files: [allowedAtLimit] } });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Gửi' })).toBeEnabled();

    rerender(<ChatPage client={client} conversationId="demo-headphones" />);
    expect(screen.getByRole('button', { name: 'Đính kèm tệp' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Gửi' })).toBeDisabled();
  });
  it('FR-12 shows retention placeholders for expired text and expired/deleted attachments', () => {
    const conversation: MockConversation = {
      id: 'demo-retention',
      participant: 'Bảo Lâm',
      listing: { title: 'Sách bài tập Giải tích', price: 50000, condition: 'Còn tốt' },
      status: 'OPEN',
      messages: [
        { id: 'expired-null', sender: 'other', type: 'TEXT', text: null, time: '08:00' },
        {
          id: 'expired-past',
          sender: 'self',
          type: 'TEXT',
          text: 'Nội dung cũ',
          expiresAt: '2026-01-01T00:00:00Z',
          time: '08:01',
        },
        {
          id: 'deleted-file',
          sender: 'other',
          type: 'ATTACHMENT',
          attachment: { status: 'DELETED', fileName: 'bai-giai.pdf', sizeBytes: 2048 },
          time: '08:02',
        },
        {
          id: 'expired-file',
          sender: 'self',
          type: 'ATTACHMENT',
          attachment: { status: 'EXPIRED', fileName: 'anh-cu.png', sizeBytes: 4096 },
          time: '08:03',
        },
        {
          id: 'expired-by-date',
          sender: 'other',
          type: 'ATTACHMENT',
          attachment: {
            status: 'ACTIVE',
            fileName: 'tai-lieu.pdf',
            sizeBytes: 1024,
            blob: new Blob(['mẫu']),
            expiresAt: '2026-01-01T00:00:00Z',
          },
          time: '08:04',
        },
      ],
    };

    render(
      <ConversationThread
        userId="user-retention"
        conversation={conversation}
        onSend={() => {}}
      />,
    );

    const history = within(screen.getByRole('log'));
    expect(history.getAllByText('Tin nhắn đã hết hạn lưu trữ')).toHaveLength(2);
    expect(history.getAllByText('Tệp đã hết hạn lưu trữ')).toHaveLength(3);
    expect(history.queryByText('Nội dung cũ')).not.toBeInTheDocument();
    expect(history.queryByRole('link', { name: /bai-giai.pdf/ })).not.toBeInTheDocument();
    expect(history.queryByRole('link', { name: /anh-cu.png/ })).not.toBeInTheDocument();
    expect(history.queryByRole('link', { name: /tai-lieu.pdf/ })).not.toBeInTheDocument();
  });

  it('CMP-22 updates text and attachment at their expiry while the conversation stays open', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T08:00:00Z'));
    const conversation: ConversationView = {
      id: 'live-retention',
      participant: 'Bảo Lâm',
      listing: {},
      status: 'OPEN',
      messages: [
        {
          id: 'retained-text',
          sender: 'other',
          type: 'TEXT',
          text: 'Mình gửi tài liệu nhé.',
          expiresAt: '2026-12-05T08:00:01Z',
          time: '15:00',
        },
        {
          id: 'retained-file',
          sender: 'other',
          type: 'ATTACHMENT',
          attachment: {
            status: 'ACTIVE',
            fileName: 'tai-lieu.pdf',
            sizeBytes: 1024,
            expiresAt: '2026-12-05T08:00:02Z',
          },
          time: '15:00',
        },
      ],
    };

    render(
      <ConversationThread
        userId="user-retention"
        conversation={conversation}
        demo={false}
        onSend={() => {}}
      />,
    );
    const history = within(screen.getByRole('log'));
    expect(history.getByText('Mình gửi tài liệu nhé.')).toBeInTheDocument();
    expect(history.getByText('tai-lieu.pdf')).toBeInTheDocument();
    expect(history.queryByText(/đã hết hạn lưu trữ/)).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(history.getByText('Tin nhắn đã hết hạn lưu trữ')).toBeInTheDocument();
    expect(history.queryByText('Mình gửi tài liệu nhé.')).not.toBeInTheDocument();
    expect(history.queryByText('Tệp đã hết hạn lưu trữ')).not.toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(history.getByText('Tệp đã hết hạn lưu trữ')).toBeInTheDocument();
  });

  it.each([
    {
      source: '6',
      match: '3',
      heading: 'Tin tìm mua phù hợp',
      title: 'Cần tìm đèn bàn học',
      amount: /100\.000/,
    },
    {
      source: '3',
      match: '6',
      heading: 'Tin đang bán phù hợp',
      title: 'Đèn bàn học LED còn tốt',
      amount: /180\.000/,
    },
  ])(
    'CMP-14 renders $heading with a link, amount and API reasons',
    async ({ source, match, heading, title, amount }) => {
      const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
      render(
        <PostDetailPage id={`a23ef463-1a6b-4b2d-a330-0e47edff021${source}`} client={client} />,
      );
      const region = within(await screen.findByRole('region', { name: heading }));
      expect(await region.findByRole('link', { name: title })).toHaveAttribute(
        'href',
        `/posts/a23ef463-1a6b-4b2d-a330-0e47edff021${match}`,
      );
      expect(region.getByText(amount)).toBeInTheDocument();
      expect(region.getByText('Hồ Chí Minh')).toBeInTheDocument();
      expect(
        within(region.getByRole('list', { name: 'Lý do phù hợp' })).getByText(
          'Giá phù hợp ngân sách',
        ),
      ).toBeInTheDocument();
    },
  );
  it('CMP-14 keeps the detail available when matches fail and reloads the suggestions on retry', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const matches = vi
      .spyOn(client, 'getPostMatches')
      .mockRejectedValueOnce(new ApiError('Missing route', 404, 'NOT_FOUND'));
    render(<PostDetailPage id="a23ef463-1a6b-4b2d-a330-0e47edff0216" client={client} />);
    const region = within(await screen.findByRole('region', { name: 'Tin tìm mua phù hợp' }));
    expect(await region.findByRole('alert')).toHaveTextContent(
      'Gợi ý tin đối ứng chưa khả dụng lúc này.',
    );
    expect(screen.getByRole('heading', { name: 'Đèn bàn học LED còn tốt' })).toBeInTheDocument();
    fireEvent.click(region.getByRole('button', { name: 'Tải lại gợi ý' }));
    expect(await region.findByRole('link', { name: 'Cần tìm đèn bàn học' })).toBeInTheDocument();
    expect(matches).toHaveBeenCalledTimes(2);
  });
  it('CMP-14 shows an empty state when the post has no suggestion', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    render(<PostDetailPage id="a23ef463-1a6b-4b2d-a330-0e47edff0210" client={client} />);
    const region = within(await screen.findByRole('region', { name: 'Tin tìm mua phù hợp' }));
    expect(await region.findByText('Chưa có tin đối ứng phù hợp.')).toBeInTheDocument();
    expect(region.queryByRole('link')).not.toBeInTheDocument();
  });
  it('saves a personal profile, including the phone number, and lets the student clear it', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const phoneNumber = '+84000000123';
    const phoneLabel = 'Số điện thoại (tùy chọn)';
    const view = render(<MarketplaceProfile tab="profile" client={client} />);
    const edit = await screen.findByRole('button', { name: 'Chỉnh sửa' });
    expect(screen.queryByRole('button', { name: 'Lưu thay đổi' })).not.toBeInTheDocument();
    fireEvent.click(edit);
    const name = screen.getByLabelText('Tên hiển thị');
    const phone = screen.getByLabelText(phoneLabel);
    expect(phone).toHaveValue('');
    expect(screen.getByLabelText('Email trường')).toHaveAttribute('readonly');
    fireEvent.change(name, { target: { value: 'Sinh viên thử nghiệm' } });
    fireEvent.change(phone, { target: { value: phoneNumber } });
    fireEvent.click(screen.getByRole('button', { name: /Tỉnh \/ Thành phố/ }));
    fireEvent.click(screen.getByRole('option', { name: 'Đà Nẵng' }));
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByText('Đã lưu hồ sơ.')).toBeInTheDocument();
    expect(screen.getByLabelText('Tài khoản Sinh viên thử nghiệm')).toBeInTheDocument();
    view.unmount();
    const reopened = render(<MarketplaceProfile tab="profile" client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh sửa' }));
    expect(screen.getByLabelText('Tên hiển thị')).toHaveValue('Sinh viên thử nghiệm');
    expect(screen.getByRole('button', { name: /Tỉnh \/ Thành phố Đà Nẵng/ })).toBeInTheDocument();
    expect(screen.getByLabelText(phoneLabel)).toHaveValue(phoneNumber);

    const updateProfile = vi.spyOn(client, 'updatePersonalProfile');
    fireEvent.change(screen.getByLabelText('Tên hiển thị'), {
      target: { value: 'Sinh viên đã đổi tên' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByText('Đã lưu hồ sơ.')).toBeInTheDocument();
    expect(updateProfile.mock.calls[0]?.[0].phoneNumber).toBeUndefined();
    expect(screen.getByText(phoneNumber)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Chỉnh sửa' }));
    fireEvent.change(screen.getByLabelText(phoneLabel), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));
    expect(await screen.findByText('Đã lưu hồ sơ.')).toBeInTheDocument();
    expect(updateProfile.mock.calls[1]?.[0].phoneNumber).toBeNull();
    reopened.unmount();
    render(<MarketplaceProfile tab="profile" client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Chỉnh sửa' }));
    expect(screen.getByLabelText(phoneLabel)).toHaveValue('');
  });
  it('saves category choices and unique keywords and reloads preferences', async () => {
    const client = await signedIn({ seedVerificationStatus: 'APPROVED' });
    const view = render(<MarketplaceProfile tab="preferences" client={client} />);
    const category = await screen.findByRole('checkbox', { name: 'Sách và giáo trình' });
    fireEvent.click(category);
    fireEvent.change(screen.getByLabelText('Từ khóa sở thích'), {
      target: { value: 'Laptop, laptop, giáo trình' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu sở thích' }));
    expect(await screen.findByText('Đã lưu sở thích.')).toBeInTheDocument();
    view.unmount();
    render(<MarketplaceProfile tab="preferences" client={client} />);
    expect(await screen.findByRole('checkbox', { name: 'Sách và giáo trình' })).toBeChecked();
    expect(screen.getByRole('button', { name: 'Xóa từ khóa Laptop' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Xóa từ khóa giáo trình' })).toBeInTheDocument();
  });
  it('withholds profile editing and preference requests from pending students', async () => {
    const client = await signedIn();
    const preferences = vi.spyOn(client, 'getPreferences');
    render(<MarketplaceProfile tab="preferences" client={client} />);
    expect(screen.getByRole('link', { name: 'Xem hồ sơ xác thực' })).toHaveAttribute(
      'href',
      '/verification',
    );
    expect(screen.queryByRole('button', { name: 'Lưu sở thích' })).not.toBeInTheDocument();
    expect(preferences).not.toHaveBeenCalled();
  });
  it('recovers from a connection error using Retry', async () => {
    const client = await signedIn();
    const feed = vi
      .spyOn(client, 'getFeed')
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    render(<MarketplaceHome client={client} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể kết nối');
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('Giáo trình Java còn mới')).toBeInTheDocument();
    expect(feed).toHaveBeenCalledTimes(2);
  });
  it('clears a rejected session and redirects on HTTP 401', async () => {
    const client = await signedIn();
    vi.spyOn(client, 'getFeed').mockRejectedValue(new ApiError('Expired', 401, 'UNAUTHORIZED'));
    render(<MarketplaceHome client={client} />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/login'));
    expect(client.getSession()).toBeNull();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
  it('keeps forbidden data hidden on HTTP 403', async () => {
    const client = await signedIn();
    vi.spyOn(client, 'getFeed').mockRejectedValue(new ApiError('Forbidden', 403, 'FORBIDDEN'));
    render(<MarketplaceHome client={client} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('không được phép');
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
  it('shows the evidence resubmission link on REJECTED home without calling feed', async () => {
    const client = await signedIn({ seedVerificationStatus: 'REJECTED' });
    const feed = vi.spyOn(client, 'getFeed');
    render(<MarketplaceHome client={client} />);
    expect(screen.getByRole('heading', { name: 'Hồ sơ xác thực cần nộp lại' })).toBeInTheDocument();
    const banner = screen.getByRole('region', { name: /Đồ cũ, giá trị mới/ });
    expect(within(banner).getByRole('link', { name: 'Nộp lại minh chứng' })).toHaveAttribute(
      'href',
      '/verification',
    );
    expect(within(banner).queryByRole('link', { name: 'Xem tin mới' })).not.toBeInTheDocument();
    expect(within(banner).queryByRole('link', { name: 'Đăng tin' })).not.toBeInTheDocument();
    expect(navigation.replace).not.toHaveBeenCalled();
    expect(feed).not.toHaveBeenCalled();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
  });
  it('clears the shared session and protected content on sign out', async () => {
    const client = await signedIn();
    render(<MarketplaceHome client={client} />);
    await screen.findByText('Giáo trình Java còn mới');
    fireEvent.click(screen.getByLabelText('Tài khoản Sinh viên mẫu'));
    fireEvent.click(screen.getByRole('button', { name: 'Đăng xuất' }));
    expect(client.getSession()).toBeNull();
    expect(screen.queryByRole('article')).not.toBeInTheDocument();
    expect(navigation.replace).toHaveBeenCalledWith('/login');
  });
  it('validates evidence, submits it, and stays PENDING without exposing card images', async () => {
    const client = await signedIn();
    const submit = vi.spyOn(client, 'submitEvidence');
    render(<VerificationPage client={client} />);
    await screen.findByRole('heading', { name: 'Thông tin sinh viên' });
    fireEvent.click(screen.getByRole('button', { name: 'Nộp hồ sơ xác thực' }));
    expect(screen.getByText('Vui lòng chọn ảnh thẻ sinh viên.')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Trường *'), { target: { value: 'PTIT' } });
    fireEvent.change(screen.getByLabelText('Mã sinh viên *'), { target: { value: 'DEMO001' } });
    const fakeImage = new File(['fake-image'], 'demo-card.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Ảnh thẻ sinh viên *'), {
      target: { files: [fakeImage] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Nộp hồ sơ xác thực' }));
    expect(
      await screen.findByText(/Đã nộp hồ sơ. Bạn có thể xem bảng tin giới hạn/),
    ).toBeInTheDocument();
    expect(client.getSession()?.user.verificationStatus).toBe('PENDING');
    expect(screen.getByRole('link', { name: /Xem bảng tin giới hạn/ })).toHaveAttribute(
      'href',
      '/',
    );
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByLabelText('Ảnh thẻ sinh viên *')).toHaveValue('');
  });
  it('blocks unsupported and oversized evidence before sending it', async () => {
    const client = await signedIn();
    const submit = vi.spyOn(client, 'submitEvidence');
    render(<VerificationPage client={client} />);
    await screen.findByRole('heading', { name: 'Thông tin sinh viên' });
    fireEvent.change(screen.getByLabelText('Trường *'), { target: { value: 'PTIT' } });
    fireEvent.change(screen.getByLabelText('Mã sinh viên *'), { target: { value: 'DEMO001' } });
    fireEvent.change(screen.getByLabelText('Ảnh thẻ sinh viên *'), {
      target: { files: [new File(['example'], 'card.webp', { type: 'image/webp' })] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Nộp hồ sơ xác thực' }));
    expect(screen.getByText('Vui lòng chọn ảnh JPG, JPEG hoặc PNG.')).toBeInTheDocument();
    const oversized = new File(['fake-image'], 'demo.png', { type: 'image/png' });
    Object.defineProperty(oversized, 'size', { value: 10 * 1024 * 1024 + 1 });
    fireEvent.change(screen.getByLabelText('Ảnh thẻ sinh viên *'), {
      target: { files: [oversized] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Nộp hồ sơ xác thực' }));
    expect(screen.getByText('Ảnh vượt giới hạn 10 MB.')).toBeInTheDocument();
    expect(submit).not.toHaveBeenCalled();
  });
  it('shows the rejection reason and returns to PENDING after submitting new evidence', async () => {
    const client = await signedIn({ seedVerificationStatus: 'REJECTED' });
    const reason = 'Ảnh thẻ chưa rõ thông tin.';
    vi.spyOn(client, 'getVerification').mockResolvedValueOnce({
      status: 'REJECTED',
      reason,
      submittedAt: '2026-11-19T01:00:00.000Z',
    });
    render(<VerificationPage client={client} />);
    await screen.findByRole('heading', { name: 'Cập nhật và nộp lại hồ sơ' });
    expect(screen.getByText(`Lý do: ${reason}`)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Trường *'), { target: { value: 'PTIT' } });
    fireEvent.change(screen.getByLabelText('Mã sinh viên *'), { target: { value: 'DEMO001' } });
    const image = new File(['fake-image'], 'new-card.jpg', { type: 'image/jpeg' });
    fireEvent.change(screen.getByLabelText('Ảnh thẻ sinh viên *'), {
      target: { files: [image] },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Nộp hồ sơ xác thực' }));
    expect(await screen.findByText('Chờ xác thực')).toBeInTheDocument();
    expect(screen.queryByText(`Lý do: ${reason}`)).not.toBeInTheDocument();
    expect(client.getSession()?.user.verificationStatus).toBe('PENDING');
  });
  it('does not expose evidence or upload controls after APPROVED', async () => {
    render(<VerificationPage client={await signedIn({ seedVerificationStatus: 'APPROVED' })} />);
    expect(
      await screen.findByRole('heading', { name: 'Bạn đã được xác thực' }),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Ảnh thẻ sinh viên *')).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
  });
  it('routes a REJECTED login to its verification profile', async () => {
    const client = createAuthApi(
      'mock',
      createAuthMockAdapter({ delayMs: 0, seedVerificationStatus: 'REJECTED' }),
    );
    render(<LoginForm client={client} />);
    fireEvent.change(screen.getByLabelText('Email trường'), { target: { value: MOCK_EMAIL } });
    fireEvent.change(screen.getByLabelText('Mật khẩu'), { target: { value: MOCK_PASSWORD } });
    fireEvent.click(screen.getByRole('button', { name: 'Đăng nhập' }));
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/verification'));
  });
});

describe('CMP-15 live chat screens', () => {
  const postId = 'a23ef463-1a6b-4b2d-a330-0e47edff0217';
  const conversationId = 'b2be2422-20e7-4cab-8a68-153b2321361c';
  const buyer = {
    id: '0d8d830e-11bd-440a-b72e-24c8bd3a519a',
    displayName: 'Người mua kiểm thử',
    email: 'buyer@ptit.edu.vn',
  };
  const seller = {
    id: 'f355bcb9-d090-4c08-a82e-28b5f4c85121',
    displayName: 'Người bán kiểm thử',
    email: 'seller@ptit.edu.vn',
  };
  const sessions: AuthApi[] = [];

  afterEach(() => {
    cleanup();
    for (const client of sessions.splice(0)) client.clearSession();
  });

  function chatServer({
    initiallyOpen = false,
    canSend = true,
    initialMessageCount = 0,
    rejectFirstSend = false,
  } = {}) {
    let open = initiallyOpen;
    let shouldRejectSend = rejectFirstSend;
    const date = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    const members = [buyer, seller].map(({ id, displayName }) => ({
      id,
      displayName,
      verificationStatus: 'APPROVED',
    }));
    const messages: ChatMessage[] = [];
    const success = (data: unknown, status = 200, meta?: object) =>
      Response.json({ success: true, data, timestamp: date, meta }, { status });

    function storeMessage(senderId: string, content: string) {
      const message: ChatMessage = {
        id: `chat-message-${messages.length + 1}`,
        conversationId,
        senderId,
        type: 'TEXT',
        content,
        createdAt: date,
        expiresAt,
      };
      messages.push(message);
      return message;
    }

    for (let index = 0; index < initialMessageCount; index += 1) {
      storeMessage(seller.id, `Lịch sử tin nhắn số ${index + 1}`);
    }

    const transport = vi.fn(async (address: string, init?: RequestInit) => {
      const { pathname, searchParams } = new URL(address);
      const queryPage = Number(searchParams.get('page') ?? 1);
      const limit = Number(searchParams.get('limit') ?? 20);
      const pageOf = (items: unknown[]) =>
        success(items.slice((queryPage - 1) * limit, queryPage * limit), 200, {
          page: queryPage,
          limit,
          total: items.length,
          totalPages: Math.ceil(items.length / limit),
        });
      const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
      const conversation = {
        id: conversationId,
        postId,
        members,
        status: 'OPEN',
        canSend,
        createdAt: date,
        lastMessageAt: messages.at(-1)?.createdAt,
      };
      if (pathname.endsWith('/auth/login')) {
        const member = body.email === buyer.email ? buyer : seller;
        return success({
          accessToken: member.id,
          tokenType: 'Bearer',
          expiresIn: 600,
          user: {
            id: member.id,
            displayName: member.displayName,
            role: 'USER',
            verificationStatus: 'APPROVED',
          },
        });
      }
      if (pathname.endsWith('/conversations')) {
        if (init?.method === 'POST') {
          expect(body).toEqual({ postId });
          open = true;
          return success(conversation, 201);
        }
        return pageOf(open ? [conversation] : []);
      }
      if (pathname.endsWith(`/conversations/${conversationId}/messages`)) {
        if (init?.method !== 'POST') return pageOf(messages);
        if (shouldRejectSend) {
          shouldRejectSend = false;
          return Response.json(
            { error: { code: 'INTERNAL_SERVER_ERROR', message: 'Lỗi' } },
            { status: 500 },
          );
        }
        const senderId = (new Headers(init.headers).get('Authorization') ?? '').replace(
          /^Bearer /,
          '',
        );
        return success(storeMessage(senderId, body.content), 201);
      }
      if (pathname.endsWith(`/posts/${postId}`)) {
        return success({
          id: postId,
          owner: { id: seller.id, displayName: seller.displayName },
          title: 'Bàn học kiểm thử',
          description: 'Tin bán thực hiện kiểm thử.',
          categoryId: 'TEXTBOOK',
          province: 'Hà Nội',
          images: [],
          status: 'ACTIVE',
          createdAt: date,
          postType: 'SELL',
          sellDetail: { price: 100000, condition: 'Còn tốt', allowPhoneReveal: true },
        });
      }
      if (pathname.endsWith(`/posts/${postId}/matches`)) return pageOf([]);
      throw new Error(`Unexpected chat test request: ${pathname}`);
    });

    async function signIn(email: string) {
      const client = createAuthApi('live', transport);
      await client.login({ email, password: 'live-test-password' });
      sessions.push(client);
      return client;
    }
    return { signIn, transport };
  }

  it('opens the server conversation from a sale and reopens it from recent conversations', async () => {
    const { signIn, transport } = chatServer();
    const client = await signIn(buyer.email);
    navigation.pathname = `/posts/${postId}`;
    render(
      <ChatOverlayProvider client={client}>
        <PostDetailPage client={client} id={postId} />
      </ChatOverlayProvider>,
    );

    fireEvent.click(await screen.findByRole('link', { name: 'Nhắn tin' }));
    const name = `Trò chuyện nhanh với ${seller.displayName}`;
    const overlay = within(await screen.findByRole('complementary', { name }));
    expect(overlay.getByRole('link', { name: 'Mở rộng trong hộp thư' })).toHaveAttribute(
      'href',
      `/messages?conversation=${conversationId}`,
    );
    expect(await overlay.findByText(/Chưa có tin nhắn/)).toBeInTheDocument();
    fireEvent.click(overlay.getByRole('button', { name: 'Đóng cửa sổ chat' }));

    fireEvent.click(screen.getByRole('button', { name: 'Tin nhắn' }));
    const recent = within(screen.getByRole('region', { name: 'Hội thoại gần đây' }));
    fireEvent.click(await recent.findByRole('link', { name: new RegExp(seller.displayName) }));
    expect(await screen.findByRole('complementary', { name })).toBeInTheDocument();
    expect(
      transport.mock.calls.filter(
        ([url, init]) => url.endsWith('/conversations') && init?.method === 'POST',
      ),
    ).toHaveLength(1);
  });

  it('keeps a failed draft and exchanges confirmed messages after manual refresh', async () => {
    const { signIn, transport } = chatServer({ rejectFirstSend: true });
    const buyerClient = await signIn(buyer.email);
    const sellerClient = await signIn(seller.email);
    navigation.pathname = '/messages';
    const buyerInbox = within(render(<ChatPage client={buyerClient} postId={postId} />).container);
    const buyerInput = await buyerInbox.findByRole('textbox', { name: 'Tin nhắn của bạn' });
    await waitFor(() => expect(buyerInput).toBeEnabled());
    const sellerInbox = within(
      render(<ChatPage client={sellerClient} conversationId={conversationId} />).container,
    );
    const sellerInput = await sellerInbox.findByRole('textbox', { name: 'Tin nhắn của bạn' });
    await waitFor(() => expect(sellerInput).toBeEnabled());
    const buyerHistory = within(buyerInbox.getByRole('log', { name: 'Lịch sử tin nhắn' }));
    const sellerHistory = within(sellerInbox.getByRole('log', { name: 'Lịch sử tin nhắn' }));

    const question = 'Bàn còn bán không?';
    fireEvent.change(buyerInput, { target: { value: question } });
    fireEvent.click(buyerInbox.getByRole('button', { name: 'Gửi' }));
    expect(await buyerInbox.findByRole('alert')).toHaveTextContent('Hệ thống đang gặp sự cố');
    expect(buyerInput).toHaveValue(question);
    expect(buyerHistory.queryByText(question)).not.toBeInTheDocument();

    fireEvent.click(buyerInbox.getByRole('button', { name: 'Gửi' }));
    expect(await buyerHistory.findByText(question)).toBeInTheDocument();
    expect(buyerInput).toHaveValue('');
    expect(sellerHistory.queryByText(question)).not.toBeInTheDocument();
    fireEvent.click(sellerInbox.getByRole('button', { name: 'Tải lại lịch sử' }));
    expect(await sellerHistory.findByText(question)).toBeInTheDocument();

    const reply = 'Còn, mình có thể hẹn xem bàn.';
    fireEvent.change(sellerInput, { target: { value: reply } });
    fireEvent.click(sellerInbox.getByRole('button', { name: 'Gửi' }));
    expect(await sellerHistory.findByText(reply)).toBeInTheDocument();
    fireEvent.click(buyerInbox.getByRole('button', { name: 'Tải lại lịch sử' }));
    expect(await buyerHistory.findByText(reply)).toBeInTheDocument();
    expect(buyerHistory.getAllByText(question)).toHaveLength(1);
    expect(
      transport.mock.calls
        .filter(([url, init]) => url.endsWith('/messages') && init?.method === 'POST')
        .map(([, init]) => new Headers(init?.headers).get('Authorization')),
    ).toEqual([`Bearer ${buyer.id}`, `Bearer ${buyer.id}`, `Bearer ${seller.id}`]);
  });

  it('shows the newest page first and loads older messages in a read-only conversation', async () => {
    const { signIn } = chatServer({
      initiallyOpen: true,
      canSend: false,
      initialMessageCount: 21,
    });
    const client = await signIn(buyer.email);
    render(<ChatPage client={client} conversationId={conversationId} />);

    const log = within(await screen.findByRole('log', { name: 'Lịch sử tin nhắn' }));
    expect(await log.findByText('Lịch sử tin nhắn số 21')).toBeInTheDocument();
    expect(log.queryByText('Lịch sử tin nhắn số 1')).not.toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Tin nhắn của bạn' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Gửi' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Xem tin cũ hơn' }));

    expect(await log.findByText('Lịch sử tin nhắn số 1')).toBeInTheDocument();
    expect(log.getByText('Lịch sử tin nhắn số 21')).toBeInTheDocument();
    expect(log.getAllByRole('listitem')).toHaveLength(21);
  });
});

describe('CMP-38 Admin verification', () => {
  const id = '752b305d-bdc8-4e14-93ee-5103dcd810f1';
  const olderId = '046b75e4-66d9-4dd8-9ad9-65043639ff24';
  const date = '2026-11-20T01:00:00.000Z';
  const olderDate = '2026-11-19T01:00:00.000Z';
  const imageEndpoint = '/api/v1/admin/verifications/download';
  const fakeImageUrl =
    imageEndpoint + '?ref=fake-reference&expires=1795230000000&token=fake-fixture';
  const renewedImageUrl = fakeImageUrl.replace('fake-fixture', 'renewed-fixture');
  const createObjectUrl = vi.fn(() => 'blob:fixture-preview');
  const revokeObjectUrl = vi.fn();

  beforeEach(() => {
    createObjectUrl.mockClear();
    revokeObjectUrl.mockClear();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createObjectUrl;
        static revokeObjectURL = revokeObjectUrl;
      },
    );
  });

  const sample = {
    id,
    userId: '2e4a8334-a943-40c4-91c9-0900d58e38a6',
    status: 'PENDING',
    displayName: 'Sinh viên kiểm thử',
    schoolEmail: 'fixture@ptit.edu.vn',
    school: 'PTIT',
    studentCode: 'DEMO001',
    cardImageUrl: fakeImageUrl,
    submittedAt: date,
    reviewedAt: null as string | null,
    reason: null as string | null,
  };

  async function setup({
    role = 'ADMIN',
    listFailure,
    initialStatus = 200,
    paginated = false,
    duplicateEvidence = false,
    reviewFailure,
    detailFailure,
    expiredImage = false,
  }: {
    role?: 'ADMIN' | 'USER';
    listFailure?: 401 | 403;
    initialStatus?: 200 | 500;
    paginated?: boolean;
    duplicateEvidence?: boolean;
    reviewFailure?: 500;
    detailFailure?: 404;
    expiredImage?: boolean;
  } = {}) {
    let record = { ...sample };
    const otherRecords = Array.from({ length: duplicateEvidence ? 99 : paginated ? 20 : 0 }, (_, index) => {
      const suffix = String(index + 1).padStart(12, '0');
      return {
        ...sample,
        id: '10000000-0000-4000-8000-' + suffix,
        userId: '20000000-0000-4000-8000-' + suffix,
        status: duplicateEvidence ? 'APPROVED' : 'PENDING',
        displayName: 'Sinh viên ' + (index + 1),
      };
    });
    let listCalls = 0;
    let detailReads = 0;
    function success(data: unknown, meta?: object) {
      return new Response(JSON.stringify({ success: true, data, timestamp: date, meta }));
    }
    function failure(status: number, code = 'FAILED') {
      return new Response(JSON.stringify({ error: { code, message: 'Yêu cầu thất bại' } }), {
        status,
      });
    }
    const transport = vi.fn(async (address: string, init?: RequestInit) => {
      const url = new URL(address);
      if (url.pathname.endsWith('/auth/login'))
        return success({
          accessToken: 'fixture-token',
          tokenType: 'Bearer',
          expiresIn: 600,
          user: {
            id: '67611d65-a830-43a2-8f3f-a81796f19288',
            displayName: 'Người kiểm thử',
            role,
            verificationStatus: 'APPROVED',
          },
        });
      if (url.pathname.endsWith('/admin/verifications')) {
        listCalls += 1;
        const status = listFailure ?? (listCalls === 1 ? initialStatus : 200);
        if (status !== 200) return failure(status);
        const page = Number(url.searchParams.get('page'));
        const limit = Number(url.searchParams.get('limit'));
        const filter = url.searchParams.get('status');
        const records = [record, ...otherRecords];
        if (duplicateEvidence) records.push({ ...record, id: olderId, submittedAt: olderDate });
        const rows = records.filter((entry) => !filter || entry.status === filter);
        return success(rows.slice((page - 1) * limit, page * limit), {
          page,
          limit,
          total: rows.length,
          totalPages: Math.ceil(rows.length / limit),
        });
      }
      if (url.pathname.endsWith('/admin/users') || url.pathname.endsWith('/admin/reports'))
        return success([], { page: 1, limit: 1, total: 0, totalPages: 0 });
      if (url.pathname === imageEndpoint) {
        if (expiredImage && url.searchParams.get('token') === 'fake-fixture')
          return failure(403, 'LINK_EXPIRED');
        return new Response('fake-image', { headers: { 'Content-Type': 'image/png' } });
      }
      if (url.pathname.endsWith('/admin/verifications/' + id)) {
        if (init?.method === 'GET') {
          if (detailFailure) return failure(detailFailure);
          detailReads += 1;
          if (expiredImage && detailReads > 1)
            return success({ ...record, cardImageUrl: renewedImageUrl });
        }
        if (init?.method === 'PATCH') {
          if (reviewFailure) return failure(reviewFailure);
          const submitted = JSON.parse(String(init.body));
          record = {
            ...record,
            status: submitted.decision,
            reviewedAt: date,
            reason: submitted.reason ?? null,
          };
        }
        return success(record);
      }
      throw new Error('Unexpected verification request');
    });
    const client = createAuthApi('live', transport);
    await client.login({ email: 'fixture@ptit.edu.vn', password: 'fixture-only' });
    const view = render(<AdminVerificationPage client={client} />);
    return { client, transport, view };
  }

  async function openDetail() {
    fireEvent.click(
      await screen.findByRole('button', { name: 'Xem hồ sơ của Sinh viên kiểm thử' }),
    );
    await screen.findByRole('heading', { name: 'Sinh viên kiểm thử' });
  }

  it('lists only pending records by default, retries a failed load, and supports pagination and filters', async () => {
    const { transport } = await setup({ initialStatus: 500, paginated: true });
    expect(await screen.findByRole('alert')).toHaveTextContent('Hệ thống đang gặp sự cố');
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    expect(await screen.findByText('21 hồ sơ · Trang 1/2')).toBeInTheDocument();
    const [url, init] = transport.mock.calls[1];
    expect(Object.fromEntries(new URL(url).searchParams)).toEqual({
      page: '1',
      limit: '100',
    });
    expect(init?.headers).toMatchObject({ Authorization: 'Bearer fixture-token' });
    expect(init?.cache).toBe('no-store');
    const callCount = transport.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Trang sau' }));
    expect(await screen.findByText('21 hồ sơ · Trang 2/2')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Trạng thái'), { target: { value: 'APPROVED' } });
    expect(await screen.findByText('Không có hồ sơ phù hợp.')).toBeInTheDocument();
    expect(transport.mock.calls).toHaveLength(callCount);
  });

  it('keeps the latest evidence per account across API pages and counts the account once', async () => {
    const { client, transport, view } = await setup({ duplicateEvidence: true });
    expect(await screen.findByText('1 hồ sơ · Trang 1/1')).toBeInTheDocument();
    const requests = transport.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/admin/verifications'));
    expect(requests.map(([url]) => new URL(url).searchParams.get('page'))).toEqual(['1', '2']);

    const stats = screen.getByLabelText('Thống kê hồ sơ xác thực');
    expect(within(stats).getByText('Chờ xét duyệt').nextElementSibling).toHaveTextContent(/^1$/);
    const row = screen.getByRole('row', { name: /Sinh viên kiểm thử/ });
    expect(row.querySelector('time[datetime="' + date + '"]')).toBeInTheDocument();
    expect(row.querySelector('time[datetime="' + olderDate + '"]')).not.toBeInTheDocument();

    await openDetail();
    expect(transport.mock.calls.some(([url]) => url.endsWith('/admin/verifications/' + id))).toBe(true);
    expect(transport.mock.calls.some(([url]) => url.endsWith('/admin/verifications/' + olderId))).toBe(false);

    view.rerender(<AdminOverviewPage client={client} />);
    const pendingMetric = await screen.findByRole('link', { name: /Hồ sơ chờ duyệt 1/ });
    expect(within(pendingMetric).getByText('1')).toBeInTheDocument();
  });

  it('requires approval confirmation and refreshes the queue', async () => {
    const { transport } = await setup();
    expect(screen.getByRole('link', { name: 'Xét duyệt hồ sơ' })).toHaveAttribute(
      'href',
      '/admin/verifications',
    );
    await openDetail();
    expect(screen.getByText('DEMO001')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Duyệt hồ sơ' }));
    expect(transport.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận duyệt' }));
    expect(await screen.findByText('Đã duyệt hồ sơ.')).toBeInTheDocument();
    expect(await screen.findByText('Không có hồ sơ chờ xét duyệt.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Duyệt hồ sơ' })).not.toBeInTheDocument();
    const mutation = transport.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(mutation?.[1]?.body).toBe(JSON.stringify({ decision: 'APPROVED' }));
    fireEvent.click(screen.getByRole('button', { name: 'Về danh sách' }));
    expect(screen.getByRole('heading', { name: 'Danh sách hồ sơ' })).toHaveFocus();
  });

  it('renders authenticated evidence only in detail and releases the image on return to the queue', async () => {
    const { transport, view } = await setup();
    await screen.findByRole('button', { name: 'Xem hồ sơ của Sinh viên kiểm thử' });
    expect(transport.mock.calls.some(([url]) => url.includes(imageEndpoint))).toBe(false);
    expect(view.container.innerHTML).not.toContain(fakeImageUrl);

    await openDetail();
    const image = await screen.findByRole('img', { name: 'Ảnh minh chứng sinh viên' });
    expect(image).toHaveAttribute('src', 'blob:fixture-preview');
    expect(view.container.innerHTML).not.toContain(fakeImageUrl);
    const evidenceRequest = transport.mock.calls.find(([url]) => url.includes(imageEndpoint));
    expect(evidenceRequest?.[1]).toMatchObject({
      headers: { Authorization: 'Bearer fixture-token' },
      cache: 'no-store',
      redirect: 'error',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Về danh sách' }));
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(evidenceRequest?.[1]?.signal?.aborted).toBe(true);
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:fixture-preview');
  });

  it('requests a fresh signed link when retrying an expired image and preserves Admin access', async () => {
    const { transport } = await setup({ expiredImage: true });
    await openDetail();
    expect(await screen.findByRole('alert')).toHaveTextContent('Liên kết ảnh đã hết hạn');
    expect(screen.getByRole('button', { name: 'Duyệt hồ sơ' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Tải lại ảnh' }));
    expect(
      await screen.findByRole('img', { name: 'Ảnh minh chứng sinh viên' }),
    ).toBeInTheDocument();
    const downloads = transport.mock.calls.filter(([url]) => url.includes(imageEndpoint));
    expect(downloads.map(([url]) => new URL(url).searchParams.get('token'))).toEqual([
      'fake-fixture',
      'renewed-fixture',
    ]);
  });

  it('rejects blank or oversized reasons and sends the trimmed reason on confirmation', async () => {
    const { transport } = await setup();
    await openDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Từ chối' }));
    const reason = screen.getByLabelText('Lý do từ chối (bắt buộc)');
    fireEvent.change(reason, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Nhập lý do từ chối');
    expect(reason).toHaveFocus();
    fireEvent.change(reason, { target: { value: 'a'.repeat(501) } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    expect(screen.getByRole('alert')).toHaveTextContent('tối đa 500 ký tự');
    expect(transport.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
    fireEvent.change(reason, { target: { value: '  Ảnh thẻ chưa rõ.  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận từ chối' }));
    expect(await screen.findByText('Đã từ chối hồ sơ.')).toBeInTheDocument();
    expect(screen.getByText('Ảnh thẻ chưa rõ.')).toBeInTheDocument();
    const mutation = transport.mock.calls.find(([, init]) => init?.method === 'PATCH');
    expect(mutation?.[1]?.body).toBe(
      JSON.stringify({ decision: 'REJECTED', reason: 'Ảnh thẻ chưa rõ.' }),
    );
  });

  it('requires a fresh detail read after an uncertain review response', async () => {
    const { transport } = await setup({ reviewFailure: 500 });
    await openDetail();
    fireEvent.click(screen.getByRole('button', { name: 'Duyệt hồ sơ' }));
    fireEvent.click(screen.getByRole('button', { name: 'Xác nhận duyệt' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Chưa xác nhận được kết quả');
    expect(screen.queryByRole('button', { name: 'Xác nhận duyệt' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tải lại hồ sơ' }));
    await screen.findByRole('button', { name: 'Duyệt hồ sơ' });
    expect(transport.mock.calls.filter(([, init]) => init?.method === 'PATCH')).toHaveLength(1);
    expect(
      transport.mock.calls.filter(([url, init]) => url.endsWith(id) && init?.method === 'GET'),
    ).toHaveLength(2);
  });

  it('keeps the Admin entry and requests inaccessible to USER accounts', async () => {
    const { transport } = await setup({ role: 'USER' });
    expect(screen.getByRole('alert')).toHaveTextContent('Bạn không có quyền xét duyệt hồ sơ.');
    expect(screen.queryByRole('link', { name: 'Xét duyệt hồ sơ' })).not.toBeInTheDocument();
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it('offers retry and a way back if the selected record is no longer available', async () => {
    const { transport } = await setup({ detailFailure: 404 });
    fireEvent.click(
      await screen.findByRole('button', { name: 'Xem hồ sơ của Sinh viên kiểm thử' }),
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy hồ sơ này.');
    expect(screen.queryByRole('button', { name: 'Duyệt hồ sơ' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại' }));
    await screen.findByRole('alert');
    expect(transport.mock.calls.filter(([url]) => url.endsWith(id))).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Về danh sách' }));
    expect(screen.getByRole('heading', { name: 'Danh sách hồ sơ' })).toHaveFocus();
  });

  it('redirects guests without requesting verification records', async () => {
    const transport = vi.fn();
    render(<AdminVerificationPage client={createAuthApi('live', transport)} />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/login'));
    expect(transport).not.toHaveBeenCalled();
  });

  it('clears the session on HTTP 401 and redirects to login', async () => {
    const { client } = await setup({ listFailure: 401 });
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/login'));
    expect(client.getSession()).toBeNull();
  });

  it('shows access denied when the backend rejects an Admin session with HTTP 403', async () => {
    const { client } = await setup({ listFailure: 403 });
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Bạn không có quyền xét duyệt hồ sơ.',
    );
    expect(screen.queryByRole('heading', { name: 'Danh sách hồ sơ' })).not.toBeInTheDocument();
    expect(client.getSession()).not.toBeNull();
  });
});
