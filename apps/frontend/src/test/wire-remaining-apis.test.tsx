import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAuthApi } from '../features/auth/api';
import { ChatPage } from '../features/chat/components/chat-page';
import { NotificationsPage } from '../features/notifications/components/notifications-page';
import { EditPostPage } from '../features/posts/components/edit-post-page';
import type { RealtimeSocketFactory, RealtimeSocketLike } from '../features/realtime/client';
import { MyReportsPage } from '../features/reports/components/my-reports-page';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), pathname: '/' }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  usePathname: () => navigation.pathname,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  navigation.push.mockReset();
  navigation.replace.mockReset();
});

const date = '2026-12-13T10:00:00Z';
const userId = '11111111-1111-4111-8111-111111111111';
const otherUserId = '22222222-2222-4222-8222-222222222222';
const categoryId = '33333333-3333-4333-8333-333333333333';
const postId = '44444444-4444-4444-8444-444444444444';
const conversationId = '55555555-5555-4555-8555-555555555555';
const attachmentId = '66666666-6666-4666-8666-666666666666';
const reportId = '77777777-7777-4777-8777-777777777777';

function success(data: unknown, meta?: { page: number; limit: number; total: number; totalPages: number }) {
  return Response.json({
    success: true,
    data,
    timestamp: date,
    ...(meta ? { meta } : {}),
  });
}

function errorJson(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

function createFakeSocketController() {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const emitted: Array<{ event: string; payload: unknown }> = [];
  const socket: RealtimeSocketLike & { connected: boolean } = {
    connected: true,
    on(event, listener) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(listener);
    },
    off(event, listener) {
      listeners.get(event)?.delete(listener);
    },
    emit(event, payload) {
      emitted.push({ event, payload });
    },
    disconnect: vi.fn(() => {
      socket.connected = false;
    }),
  };

  const factory: RealtimeSocketFactory = vi.fn(() => socket);
  function trigger(event: string, payload: unknown) {
    for (const listener of listeners.get(event) ?? []) {
      listener(payload);
    }
  }

  return { socket, factory, emitted, trigger };
}

async function signIn(
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>,
  realtimeFactory?: RealtimeSocketFactory,
) {
  const transport = vi.fn(async (address: string, init?: RequestInit) => {
    const url = new URL(address);
    if (url.pathname.endsWith('/auth/login')) {
      return success({
        accessToken: 'jwt-live-token',
        tokenType: 'Bearer',
        expiresIn: 3600,
        user: {
          id: userId,
          displayName: 'Nguyễn Minh',
          schoolEmail: 'minh@ptit.edu.vn',
          role: 'USER',
          verificationStatus: 'APPROVED',
        },
      });
    }
    return handler(url, init);
  });

  const client = createAuthApi('live', transport, realtimeFactory);
  await client.login({ email: 'minh@ptit.edu.vn', password: 'Password123!' });
  return { client, transport };
}

describe('EditPostPage (PATCH /posts/:id)', () => {
  it('loads a SELL post, validates and saves updates via PATCH /posts/:id', async () => {
    let currentPost = {
      id: postId,
      postType: 'SELL' as const,
      status: 'ACTIVE' as const,
      title: 'Bàn học gỗ cũ',
      description: 'Còn chắc chắn, ít trầy xước.',
      categoryId,
      province: 'Hà Nội',
      createdAt: date,
      owner: { id: userId, displayName: 'Nguyễn Minh', reputationScore: 4.8 },
      images: [{ id: 'img-1', url: 'https://example.com/desk.jpg', sortOrder: 0 }],
      sellDetail: { price: 350000, condition: 'Còn tốt', allowPhoneReveal: true },
    };

    const { client, transport } = await signIn(async (url, init) => {
      if (url.pathname.endsWith('/categories') && init?.method === 'GET') {
        return success(
          [{ id: categoryId, name: 'Nội thất phòng trọ' }],
          { page: 1, limit: 100, total: 1, totalPages: 1 },
        );
      }
      if (url.pathname.endsWith(`/posts/${postId}`) && init?.method === 'GET') {
        return success(currentPost);
      }
      if (url.pathname.endsWith(`/posts/${postId}`) && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body)) as Record<string, unknown>;
        currentPost = {
          ...currentPost,
          title: String(body.title),
          description: String(body.description),
          province: String(body.province),
          sellDetail: {
            price: Number(body.price),
            condition: String(body.condition),
            allowPhoneReveal: Boolean(body.allowPhoneReveal),
          },
        };
        return success(currentPost);
      }
      throw new Error(`Unexpected request: ${url.pathname}`);
    });

    render(<EditPostPage client={client} postId={postId} postType="SELL" />);

    const titleInput = await screen.findByLabelText('Tiêu đề');
    expect(titleInput).toHaveValue('Bàn học gỗ cũ');
    expect(screen.getByLabelText('Giá bán (₫)')).toHaveValue('350.000');

    fireEvent.change(titleInput, { target: { value: 'Bàn học gỗ thông 1m2' } });
    fireEvent.change(screen.getByLabelText('Giá bán (₫)'), { target: { value: '420000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Đã lưu thay đổi bài đăng.');
    const patchCall = transport.mock.calls.find(
      ([address, init]) => address.endsWith(`/posts/${postId}`) && init?.method === 'PATCH',
    );
    expect(patchCall).toBeDefined();
    expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({
      title: 'Bàn học gỗ thông 1m2',
      description: 'Còn chắc chắn, ít trầy xước.',
      categoryId,
      province: 'Hà Nội',
      price: 420000,
      condition: 'Còn tốt',
      allowPhoneReveal: true,
    });
  });

  it('disables editing when the post is SOLD', async () => {
    const { client } = await signIn(async (url, init) => {
      if (url.pathname.endsWith('/categories')) {
        return success(
          [{ id: categoryId, name: 'Sách giáo trình' }],
          { page: 1, limit: 100, total: 1, totalPages: 1 },
        );
      }
      if (url.pathname.endsWith(`/posts/${postId}`) && init?.method === 'GET') {
        return success({
          id: postId,
          postType: 'SELL',
          status: 'SOLD',
          title: 'Giáo trình Giải tích',
          description: 'Đã bán xong.',
          categoryId,
          province: 'Hồ Chí Minh',
          createdAt: date,
          owner: { id: userId, displayName: 'Nguyễn Minh' },
          images: [],
          sellDetail: { price: 50000, condition: 'Mới', allowPhoneReveal: false },
        });
      }
      throw new Error(`Unexpected request: ${url.pathname}`);
    });

    render(<EditPostPage client={client} postId={postId} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Tin ở trạng thái Đã bán không thể chỉnh sửa nội dung.',
    );
    expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeDisabled();
  });
});

describe('Chat attachment download and Realtime /ws integration', () => {
  it('downloads active server attachments via /content with Bearer auth and handles expired 409', async () => {
    const createObjectURL = vi.fn(() => 'blob:server-file');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = revokeObjectURL;
      },
    );
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    let expiredOnServer = false;
    const { client, transport } = await signIn(async (url, init) => {
      if (url.pathname.endsWith('/conversations') && init?.method === 'GET') {
        return success(
          [
            {
              id: conversationId,
              postId,
              status: 'OPEN',
              members: [
                { id: userId, displayName: 'Nguyễn Minh', verificationStatus: 'APPROVED' },
                { id: otherUserId, displayName: 'Trần Lan', verificationStatus: 'APPROVED' },
              ],
              lastMessageAt: date,
              createdAt: date,
              canSend: true,
            },
          ],
          { page: 1, limit: 20, total: 1, totalPages: 1 },
        );
      }
      if (url.pathname.endsWith(`/conversations/${conversationId}/messages`) && init?.method === 'GET') {
        return success(
          [
            {
              id: 'msg-att-1',
              conversationId,
              senderId: otherUserId,
              type: 'ATTACHMENT',
              content: null,
              attachment: {
                id: attachmentId,
                fileName: 'hoa-don.pdf',
                mimeType: 'application/pdf',
                sizeBytes: 2048,
                status: 'ACTIVE',
                downloadUrl: `/api/v1/conversations/${conversationId}/attachments/${attachmentId}/content`,
                expiresAt: '2099-12-31T00:00:00Z',
              },
              createdAt: date,
              expiresAt: '2099-12-31T00:00:00Z',
            },
          ],
          { page: 1, limit: 20, total: 1, totalPages: 1 },
        );
      }
      if (url.pathname.endsWith(`/posts/${postId}`) && init?.method === 'GET') {
        return success({
          id: postId,
          postType: 'SELL',
          status: 'ACTIVE',
          title: 'Máy tính bỏ túi',
          description: 'Còn mới.',
          categoryId,
          province: 'Hà Nội',
          createdAt: date,
          images: [],
          sellDetail: { price: 120000, condition: 'Tốt', allowPhoneReveal: true },
        });
      }
      if (
        url.pathname === `/api/v1/conversations/${conversationId}/attachments/${attachmentId}/content`
      ) {
        if (expiredOnServer) {
          return errorJson(409, 'ATTACHMENT_EXPIRED', 'Tệp đính kèm đã hết hạn.');
        }
        return new Response(new Blob(['pdf-content'], { type: 'application/pdf' }), {
          status: 200,
          headers: { 'Content-Type': 'application/pdf' },
        });
      }
      throw new Error(`Unexpected request: ${url.pathname}`);
    });

    render(<ChatPage client={client} conversationId={conversationId} />);

    const downloadButton = await screen.findByRole('button', { name: 'Tải tệp hoa-don.pdf' });
    fireEvent.click(downloadButton);

    await waitFor(() => expect(clickSpy).toHaveBeenCalledTimes(1));
    const downloadCall = transport.mock.calls.find(([address]) =>
      address.endsWith(`/conversations/${conversationId}/attachments/${attachmentId}/content`),
    );
    expect(downloadCall).toBeDefined();
    expect(new Headers(downloadCall?.[1]?.headers).get('Authorization')).toBe('Bearer jwt-live-token');

    // Second render testing 409 expired transition on click
    cleanup();
    expiredOnServer = true;
    render(<ChatPage client={client} conversationId={conversationId} />);
    const retryDownloadButton = await screen.findByRole('button', { name: 'Tải tệp hoa-don.pdf' });
    fireEvent.click(retryDownloadButton);
    expect(await screen.findByText('Tệp đã hết hạn lưu trữ')).toBeInTheDocument();
  });

  it('appends incoming chat messages and notifications via /ws and handles revocation', async () => {
    const ws = createFakeSocketController();
    let notificationsFetchCount = 0;
    let reportsFetchCount = 0;

    const { client } = await signIn(async (url, init) => {
      if (url.pathname.endsWith('/conversations') && init?.method === 'GET') {
        return success(
          [
            {
              id: conversationId,
              postId,
              status: 'OPEN',
              members: [
                { id: userId, displayName: 'Nguyễn Minh', verificationStatus: 'APPROVED' },
                { id: otherUserId, displayName: 'Trần Lan', verificationStatus: 'APPROVED' },
              ],
              lastMessageAt: date,
              createdAt: date,
              canSend: true,
            },
          ],
          { page: 1, limit: 20, total: 1, totalPages: 1 },
        );
      }
      if (url.pathname.endsWith(`/conversations/${conversationId}/messages`)) {
        return success([], { page: 1, limit: 20, total: 0, totalPages: 0 });
      }
      if (url.pathname.endsWith(`/posts/${postId}`)) {
        return success({
          id: postId,
          postType: 'SELL',
          status: 'ACTIVE',
          title: 'Đèn bàn học',
          description: 'Ánh sáng vàng.',
          categoryId,
          province: 'Hà Nội',
          createdAt: date,
          images: [],
          sellDetail: { price: 80000, condition: 'Tốt', allowPhoneReveal: false },
        });
      }
      if (url.pathname.endsWith('/me/notifications')) {
        notificationsFetchCount += 1;
        return success([], { page: 1, limit: 20, total: 0, totalPages: 0 });
      }
      if (url.pathname.endsWith('/me/reports')) {
        reportsFetchCount += 1;
        return success([], { page: 1, limit: 10, total: 0, totalPages: 0 });
      }
      throw new Error(`Unexpected request: ${url.pathname}`);
    }, ws.factory);

    const chatRender = render(<ChatPage client={client} conversationId={conversationId} />);
    const log = within(await chatRender.findByRole('log', { name: 'Lịch sử tin nhắn' }));
    await waitFor(() =>
      expect(ws.emitted).toContainEqual({
        event: 'join_conversation',
        payload: { conversationId },
      }),
    );

    act(() => {
      ws.trigger('message.created', {
        conversationId,
        message: {
          id: 'ws-msg-1',
          conversationId,
          senderId: otherUserId,
          type: 'TEXT',
          content: 'Tin nhắn realtime từ WebSocket!',
          createdAt: date,
          expiresAt: '2099-12-31T00:00:00Z',
        },
      });
    });

    expect(await log.findByText('Tin nhắn realtime từ WebSocket!')).toBeInTheDocument();
    chatRender.unmount();
    expect(ws.emitted).toContainEqual({
      event: 'leave_conversation',
      payload: { conversationId },
    });

    const notifRender = render(<NotificationsPage client={client} />);
    await waitFor(() => expect(notificationsFetchCount).toBe(1));
    act(() => {
      ws.trigger('notification.created', {
        id: 'ws-notif-1',
        userId,
        type: 'REPORT_CREATED',
        title: 'Thông báo mới realtime',
        content: 'Báo cáo vừa được cập nhật.',
        referenceId: null,
        createdAt: date,
      });
    });
    expect(await notifRender.findByText('Thông báo mới realtime')).toBeInTheDocument();
    notifRender.unmount();

    const reportsRender = render(<MyReportsPage client={client} />);
    await waitFor(() => expect(reportsFetchCount).toBe(1));
    act(() => {
      ws.trigger('report.updated', {
        reportId,
        status: 'RESOLVED_VALID',
        updatedAt: date,
      });
    });
    await waitFor(() => expect(reportsFetchCount).toBe(2));

    act(() => {
      ws.trigger('error', { code: 'ACCOUNT_SUSPENDED', message: 'Bị khóa' });
    });
    expect(client.getSession()).toBeNull();
    reportsRender.unmount();
  });
});

