import React from 'react';
import { webcrypto } from 'node:crypto';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAuthApi, type AuthApi } from '../features/auth/api';
import {
  createAuthMockAdapter,
  MOCK_APPROVED_EMAIL,
  MOCK_PASSWORD,
} from '../features/auth/mock-adapter';
import { MyPostsPage } from '../features/posts/components/my-posts-page';
import { PostDetailPage } from '../features/posts/components/post-detail-page';
import { PurchasesPage } from '../features/posts/components/purchases-page';

const navigation = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), pathname: '/' }));
vi.mock('next/navigation', () => ({
  useRouter: () => navigation,
  usePathname: () => navigation.pathname,
}));

// jsdom does not implement modal dialogs.
beforeAll(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const date = '2026-12-13T10:00:00Z';
const sellerId = '11111111-1111-4111-8111-111111111111';
const buyerId = '22222222-2222-4222-8222-222222222222';
const otherBuyerId = '33333333-3333-4333-8333-333333333333';
const postId = '44444444-4444-4444-8444-444444444444';
const clients: AuthApi[] = [];

afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.clearSession();
  vi.restoreAllMocks();
  navigation.replace.mockReset();
});

function success(data: unknown, meta?: object) {
  return Response.json({ success: true, data, timestamp: date, ...(meta ? { meta } : {}) });
}

function errorJson(status: number, code: string, message: string) {
  return Response.json({ error: { code, message } }, { status });
}

const myPost = {
  id: postId,
  title: 'Bàn học gấp gọn',
  postType: 'SELL',
  status: 'ACTIVE',
  createdAt: date,
  thumbnailUrl: null,
  price: 150000,
};

function postDetail(status: string, buyer?: { id: string; displayName: string }) {
  return {
    id: postId,
    owner: { id: sellerId, displayName: 'Người bán' },
    ...(buyer ? { buyer } : {}),
    title: myPost.title,
    description: 'Bàn học còn tốt.',
    categoryId: 'DORM',
    province: 'Hà Nội',
    images: [],
    status,
    createdAt: date,
    postType: 'SELL',
    sellDetail: { price: 150000, condition: 'Còn tốt', allowPhoneReveal: false },
  };
}

type Handler = (pathname: string, init?: RequestInit, url?: URL) => Response | undefined;

async function signIn(userId: string, displayName: string, handler: Handler) {
  const transport = vi.fn(async (address: string, init?: RequestInit) => {
    const url = new URL(address);
    if (url.pathname.endsWith('/auth/login')) {
      return success({
        accessToken: `token-${userId}`,
        tokenType: 'Bearer',
        expiresIn: 600,
        user: { id: userId, displayName, role: 'USER', verificationStatus: 'APPROVED' },
      });
    }
    const result = handler(url.pathname, init, url);
    if (result) return result;
    throw new Error(`Unexpected request ${init?.method ?? 'GET'} ${url.pathname}`);
  });
  const client = createAuthApi('live', transport);
  await client.login({ email: 'student@ptit.edu.vn', password: 'test-password' });
  clients.push(client);
  return { client, transport };
}

function sellerServer({ rejectFirstBuyer = false } = {}) {
  const soldBodies: unknown[] = [];
  let rejectBuyer = rejectFirstBuyer;
  const handler: Handler = (pathname, init, url) => {
    if (pathname.endsWith('/me/posts')) {
      const status = url?.searchParams.get('status');
      const items = !status || status === 'ACTIVE' ? [myPost] : [];
      return success(items, { page: 1, limit: 6, total: items.length, totalPages: items.length ? 1 : 0 });
    }
    if (pathname.endsWith(`/posts/${postId}/buyer-candidates`)) {
      return success([
        { id: buyerId, displayName: 'Lan Anh', interaction: 'BOTH', lastInteractionAt: date },
        {
          id: otherBuyerId,
          displayName: 'Minh Đức',
          interaction: 'PHONE_REVEAL',
          lastInteractionAt: date,
        },
      ]);
    }
    if (pathname.endsWith(`/posts/${postId}/sold`) && init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      soldBodies.push(body);
      if (rejectBuyer && body.buyerId) {
        rejectBuyer = false;
        return errorJson(422, 'BUYER_NOT_ELIGIBLE', 'Buyer not eligible');
      }
      return success(
        postDetail(
          'SOLD',
          body.buyerId ? { id: body.buyerId, displayName: 'Lan Anh' } : undefined,
        ),
      );
    }
    return undefined;
  };
  return { handler, soldBodies };
}

async function openSoldDialog(client: AuthApi) {
  render(<MyPostsPage client={client} />);
  fireEvent.click(await screen.findByRole('button', { name: `Đánh dấu đã bán ${myPost.title}` }));
  const dialog = await screen.findByRole('dialog', { hidden: true });
  return within(dialog);
}

describe('Assigning the buyer when marking a post sold', () => {
  it('lists interacted users and sends the chosen buyerId', async () => {
    const { handler, soldBodies } = sellerServer();
    const { client } = await signIn(sellerId, 'Người bán', handler);
    const dialog = await openSoldDialog(client);

    const lanAnh = await dialog.findByRole('radio', { name: /Lan Anh/, hidden: true });
    expect(dialog.getByText('Đã nhắn tin · Đã xem SĐT')).toBeInTheDocument();
    expect(dialog.getByText('Đã xem SĐT')).toBeInTheDocument();
    expect(dialog.getByRole('radio', { name: /Bán cho người ngoài hệ thống/, hidden: true })).toBeInTheDocument();

    // A choice is required when there are candidates.
    fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận', hidden: true }));
    expect(await dialog.findByText(/Vui lòng chọn người mua/)).toBeInTheDocument();
    expect(soldBodies).toHaveLength(0);

    fireEvent.click(lanAnh);
    fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận', hidden: true }));
    await waitFor(() => expect(soldBodies).toEqual([{ buyerId }]));
    expect(await screen.findByText(/thành Đã bán/)).toBeInTheDocument();
  });

  it('sends no buyerId when sold outside the platform', async () => {
    const { handler, soldBodies } = sellerServer();
    const { client } = await signIn(sellerId, 'Người bán', handler);
    const dialog = await openSoldDialog(client);

    fireEvent.click(
      await dialog.findByRole('radio', { name: /Bán cho người ngoài hệ thống/, hidden: true }),
    );
    fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận', hidden: true }));
    await waitFor(() => expect(soldBodies).toEqual([{}]));
  });

  it('explains BUYER_NOT_ELIGIBLE and lets the seller choose again', async () => {
    const { handler, soldBodies } = sellerServer({ rejectFirstBuyer: true });
    const { client } = await signIn(sellerId, 'Người bán', handler);
    const dialog = await openSoldDialog(client);

    fireEvent.click(await dialog.findByRole('radio', { name: /Minh Đức/, hidden: true }));
    fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận', hidden: true }));
    expect(
      await dialog.findByText(/chưa từng nhắn tin hoặc xem số điện thoại/),
    ).toBeInTheDocument();
    expect(soldBodies).toEqual([{ buyerId: otherBuyerId }]);

    fireEvent.click(await dialog.findByRole('radio', { name: /Lan Anh/, hidden: true }));
    fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận', hidden: true }));
    await waitFor(() => expect(soldBodies).toEqual([{ buyerId: otherBuyerId }, { buyerId }]));
  });

  it('offers only the outside option when nobody interacted', async () => {
    const soldBodies: unknown[] = [];
    const { handler: base } = sellerServer();
    const { client } = await signIn(sellerId, 'Người bán', (pathname, init, url) => {
      if (pathname.endsWith('/buyer-candidates')) return success([]);
      if (pathname.endsWith('/sold')) {
        soldBodies.push(JSON.parse(String(init?.body)));
        return success(postDetail('SOLD'));
      }
      return base(pathname, init, url);
    });
    const dialog = await openSoldDialog(client);

    expect(await dialog.findByText(/Chưa có ai nhắn tin/)).toBeInTheDocument();
    const outside = dialog.getByRole('radio', { name: /Bán cho người ngoài hệ thống/, hidden: true });
    expect(outside).toBeChecked();
    expect(dialog.getAllByRole('radio', { hidden: true })).toHaveLength(1);
    fireEvent.click(dialog.getByRole('button', { name: 'Xác nhận', hidden: true }));
    await waitFor(() => expect(soldBodies).toEqual([{}]));
  });
});

describe('Purchases page', () => {
  it('lists purchased posts linking to their detail page', async () => {
    const { client, transport } = await signIn(buyerId, 'Lan Anh', (pathname) => {
      if (pathname.endsWith('/me/purchases')) {
        return success([{ ...myPost, status: 'SOLD' }], {
          page: 1,
          limit: 10,
          total: 1,
          totalPages: 1,
        });
      }
      return undefined;
    });
    render(<PurchasesPage client={client} />);

    expect(screen.getByRole('heading', { name: 'Đồ đã mua' })).toBeInTheDocument();
    const list = await screen.findByRole('list', { name: 'Danh sách đồ đã mua' });
    expect(within(list).getByRole('link', { name: myPost.title })).toHaveAttribute(
      'href',
      `/posts/${postId}`,
    );
    expect(screen.getByRole('link', { name: /Đồ đã mua/ })).toHaveAttribute('aria-current', 'page');
    const url = new URL(String(transport.mock.calls.at(-1)?.[0]));
    expect(url.pathname.endsWith('/me/purchases')).toBe(true);
    expect(url.searchParams.get('page')).toBe('1');
  });

  it('shows an empty state', async () => {
    const { client } = await signIn(buyerId, 'Lan Anh', (pathname) =>
      pathname.endsWith('/me/purchases')
        ? success([], { page: 1, limit: 10, total: 0, totalPages: 0 })
        : undefined,
    );
    render(<PurchasesPage client={client} />);
    expect(await screen.findByText(/Chưa có món nào/)).toBeInTheDocument();
  });
});

describe('Post detail for a SOLD post with an assigned buyer', () => {
  it('lets the assigned buyer see the purchase and report it', async () => {
    const { client } = await signIn(buyerId, 'Lan Anh', (pathname) =>
      pathname.endsWith(`/posts/${postId}`)
        ? success(postDetail('SOLD', { id: buyerId, displayName: 'Lan Anh' }))
        : undefined,
    );
    render(<PostDetailPage client={client} id={postId} />);

    expect(await screen.findByText('Bạn đã mua món này.')).toBeInTheDocument();
    expect(screen.getByText('Đã bán')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Nhắn tin' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Báo cáo' }));
    expect(await screen.findByRole('dialog', { hidden: true })).toBeInTheDocument();
  });

  it('shows the buyer name to the owner without a report action', async () => {
    const { client } = await signIn(sellerId, 'Người bán', (pathname) =>
      pathname.endsWith(`/posts/${postId}`)
        ? success(postDetail('SOLD', { id: buyerId, displayName: 'Lan Anh' }))
        : undefined,
    );
    render(<PostDetailPage client={client} id={postId} />);

    const buyerLabel = await screen.findByText('Người mua');
    expect(buyerLabel.nextElementSibling).toHaveTextContent('Lan Anh');
    expect(screen.queryByText('Bạn đã mua món này.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Báo cáo' })).not.toBeInTheDocument();
  });

  it('treats a missing buyer key as no buyer', async () => {
    const { client } = await signIn(otherBuyerId, 'Minh Đức', (pathname) =>
      pathname.endsWith(`/posts/${postId}`) ? success(postDetail('ACTIVE')) : undefined,
    );
    const detail = await client.getPostDetail(postId);
    expect(detail.buyer).toBeNull();
  });
});

describe('Mock adapter buyer endpoints', () => {
  it('serves the demo purchase, its detail to the buyer, and rejects non-owners', async () => {
    vi.stubGlobal('crypto', webcrypto);
    const client = createAuthApi('mock', createAuthMockAdapter({ delayMs: 0 }));
    clients.push(client);
    await client.login({ email: MOCK_APPROVED_EMAIL, password: MOCK_PASSWORD });

    const purchases = await client.listPurchases({ page: 1 });
    expect(purchases.data).toHaveLength(1);
    const [purchase] = purchases.data;
    expect(purchase.status).toBe('SOLD');

    const detail = await client.getPostDetail(purchase.id);
    expect(detail.buyer?.id).toBe(client.getSession()?.user.id);

    await expect(client.listBuyerCandidates(purchase.id)).rejects.toMatchObject({ status: 403 });
    await expect(client.markSold(purchase.id)).rejects.toMatchObject({ status: 403 });
    vi.unstubAllGlobals();
  });
});
