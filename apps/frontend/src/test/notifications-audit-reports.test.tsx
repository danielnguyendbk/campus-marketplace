import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from '../services/api';
import { createAuthApi } from '../features/auth/api';
import { createNotificationsApi } from '../features/notifications/api';
import { NotificationsPage } from '../features/notifications/components/notifications-page';
import { AdminAuditLogsPage } from '../features/marketplace/components/admin-audit-logs-page';
import { MyReportsPage } from '../features/reports/components/my-reports-page';
import { AdminReportsPage, ReportEvidencePanel } from '../features/marketplace/components/admin-reports-page';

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

const userId = 'a23ef463-1a6b-4b2d-a330-0e47edff0217';
const otherId = 'b23ef463-1a6b-4b2d-a330-0e47edff0217';
const reportId = 'c23ef463-1a6b-4b2d-a330-0e47edff0217';
const date = '2026-12-11T09:00:00Z';
const notification = {
  id: reportId, type: 'REPORT_CREATED', title: 'Bạn có báo cáo cần phản hồi',
  content: 'Vui lòng kiểm tra thông tin.', referenceType: 'REPORT', referenceId: reportId,
  isRead: false, createdAt: date,
};
const report = {
  id: reportId, postId: otherId, buyerId: otherId, sellerId: userId,
  reasonCode: 'MISLEADING_INFO', description: 'Thông tin cần làm rõ.',
  status: 'WAITING_SELLER_RESPONSE', createdAt: date, responseDeadlineAt: '2099-12-13T09:00:00Z',
};
const audit = {
  id: reportId, actorType: 'SYSTEM', action: 'REPORT_NO_RESPONSE_TIMEOUT',
  targetType: 'REPORT', targetId: reportId,
  details: { previousStatus: 'WAITING_SELLER_RESPONSE', newStatus: 'NO_RESPONSE' }, createdAt: date,
};
function success(data: unknown, page?: number, total = 1) {
  return Response.json({ success: true, data, timestamp: date,
    ...(page === undefined ? {} : { meta: { page, limit: 20, total, totalPages: Math.ceil(total / 20) } }),
  });
}
function failure(status: number) {
  return Response.json({ error: { code: 'FORBIDDEN', message: 'Không được phép.' } }, { status });
}

async function session({ role = 'USER', status = 'APPROVED', handler }: {
  role?: 'USER' | 'ADMIN';
  status?: 'APPROVED' | 'PENDING';
  handler: (url: URL, init?: RequestInit) => Response | Promise<Response>;
}) {
  const transport = vi.fn(async (address: string, init?: RequestInit) => {
    const url = new URL(address);
    if (url.pathname.endsWith('/auth/login')) return success({
      accessToken: 'notification-audit-test-token', tokenType: 'Bearer', expiresIn: 600,
      user: { id: userId, displayName: 'Sinh viên test', role, verificationStatus: status },
    });
    return handler(url, init);
  });
  const client = createAuthApi('live', transport);
  await client.login({ email: 'student@ptit.edu.vn', password: 'Password123!' });
  return { client, transport };
}

describe('CMP-25 notifications integration', () => {
  it('allows PENDING users to load notifications and marks read only after confirmation', async () => {
    let isRead = false;
    const { client, transport } = await session({ status: 'PENDING', handler: (url, init) => {
      if (init?.method === 'PATCH') { isRead = true; return success({ ...notification, isRead }); }
      return success([{ ...notification, isRead }], 1);
    } });
    render(<NotificationsPage client={client} />);
    expect(await screen.findByText(notification.title)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    expect(await screen.findByText('Đã đọc')).toBeInTheDocument();
    expect(transport.mock.calls.some(([url, init]) =>
      url.endsWith(`/me/notifications/${reportId}/read`) && init?.method === 'PATCH',
    )).toBe(true);
    act(() => client.clearSession());
  });

  it('filters unread on the server, paginates and recovers when the last unread page disappears', async () => {
    let marked = false;
    const { client, transport } = await session({ handler: (url, init) => {
      if (init?.method === 'PATCH') { marked = true; return success({ ...notification, isRead: true }); }
      const page = Number(url.searchParams.get('page'));
      return success(marked ? [] : [{ ...notification, title: `Thông báo trang ${page}` }], page, marked ? 0 : 21);
    } });
    render(<NotificationsPage client={client} />);
    await screen.findByText('Thông báo trang 1');
    fireEvent.click(screen.getByRole('button', { name: 'Chưa đọc' }));
    await screen.findByText('Thông báo trang 1');
    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    await screen.findByText('Thông báo trang 2');
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    await screen.findByText('Bạn đã đọc hết thông báo.');
    expect(transport.mock.calls.some(([url]) => url.includes('page=2') && url.includes('isRead=false'))).toBe(true);
    act(() => client.clearSession());
  });

  it('keeps an unread item available for retry after a failed mark', async () => {
    const { client } = await session({ handler: (_url, init) =>
      init?.method === 'PATCH' ? failure(500) : success([notification], 1),
    });
    render(<NotificationsPage client={client} />);
    await screen.findByText(notification.title);
    fireEvent.click(screen.getByRole('button', { name: 'Đánh dấu đã đọc' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Đánh dấu đã đọc' })).toBeEnabled();
    expect(screen.getByText('Chưa đọc', { selector: 'span' })).toBeInTheDocument();
    act(() => client.clearSession());
  });

  it.each(['seller', 'buyer', 'admin'] as const)('opens the related report for a %s', async (role) => {
    const { client } = await session({ role: role === 'admin' ? 'ADMIN' : 'USER', handler: (url) => {
      if (url.pathname.endsWith(`/reports/${reportId}`)) {
        return success({ ...report, sellerId: role === 'buyer' ? otherId : userId, buyerId: role === 'buyer' ? userId : otherId });
      }
      return success([{ ...notification, isRead: true }], 1);
    } });
    render(<NotificationsPage client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Xem nội dung liên quan' }));
    const path = role === 'seller' ? `/reports/${reportId}`
      : role === 'admin' ? `/admin/reports?reportId=${reportId}` : `/reports?reportId=${reportId}`;
    await waitFor(() => expect(navigation.push).toHaveBeenCalledWith(path));
    act(() => client.clearSession());
  });

  it('clears an expired session without leaving private notifications visible', async () => {
    const { client } = await session({ handler: () => failure(401) });
    render(<NotificationsPage client={client} />);
    await waitFor(() => expect(client.getSession()).toBeNull());
    expect(screen.queryByText(notification.title)).not.toBeInTheDocument();
  });

  it('retries a failed notification list request', async () => {
    let calls = 0;
    const { client } = await session({ handler: () => ++calls === 1 ? failure(500) : success([], 1, 0) });
    render(<NotificationsPage client={client} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Thử lại' }));
    await screen.findByText('Bạn chưa có thông báo nào.');
    act(() => client.clearSession());
  });

  it('rejects malformed notification data and a mismatched mark-read response', async () => {
    const transport = vi.fn().mockResolvedValueOnce(success([{ ...notification, createdAt: 'invalid' }], 1))
      .mockResolvedValueOnce(success({ ...notification, id: otherId, isRead: true }));
    const api = createNotificationsApi(new ApiClient('http://localhost:4000/api/v1', transport));
    await expect(api.listNotifications(1, false)).rejects.toMatchObject({ code: 'INVALID_RESPONSE_DATA' });
    await expect(api.markNotificationRead(reportId)).rejects.toMatchObject({ code: 'INVALID_RESPONSE_DATA' });
  });
});

describe('CMP-25 audit integration', () => {
  it('shows SYSTEM details, validates filters and paginates filtered results', async () => {
    const { client, transport } = await session({ role: 'ADMIN', handler: (url) =>
      success([audit], Number(url.searchParams.get('page')), 21),
    });
    render(<AdminAuditLogsPage client={client} />);
    await screen.findByText(audit.action);
    expect(screen.getByText('Hệ thống')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Xem chi tiết thao tác'));
    expect(screen.getByText(/previousStatus/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Mã đối tượng'), { target: { value: 'bad-id' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lọc' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('UUID v4');
    fireEvent.change(screen.getByLabelText('Mã đối tượng'), { target: { value: reportId } });
    fireEvent.change(screen.getByLabelText('Loại đối tượng'), { target: { value: 'REPORT' } });
    fireEvent.click(screen.getByRole('button', { name: 'Lọc' }));
    await screen.findByText(audit.action);
    fireEvent.click(screen.getByRole('button', { name: 'Sau' }));
    await screen.findByText('Trang 2 / 2');
    expect(transport.mock.calls.some(([url]) =>
      url.includes('page=2') && url.includes(`targetId=${reportId}`) && url.includes('targetType=REPORT'),
    )).toBe(true);
    act(() => client.clearSession());
  });

  it('blocks ordinary users before requesting audit data', async () => {
    const { client, transport } = await session({ handler: () => success([audit], 1) });
    render(<AdminAuditLogsPage client={client} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('không có quyền');
    expect(transport.mock.calls.some(([url]) => url.includes('/admin/audit-logs'))).toBe(false);
    await expect(client.listAuditLogs({ targetType: '', targetId: '' }, 1)).rejects.toMatchObject({ status: 403 });
    act(() => client.clearSession());
  });

  it.each([401, 403])('handles server denial %s without exposing audit rows', async (status) => {
    const { client } = await session({ role: 'ADMIN', handler: () => failure(status) });
    render(<AdminAuditLogsPage client={client} />);
    if (status === 401) await waitFor(() => expect(client.getSession()).toBeNull());
    else expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(audit.action)).not.toBeInTheDocument();
    act(() => client.clearSession());
  });
});

describe('CMP-23 report entry points', () => {
  it.each([true, false])('shows the explanation entry only for the seller (%s)', async (seller) => {
    const data = { ...report, sellerId: seller ? userId : otherId, buyerId: seller ? otherId : userId };
    const { client } = await session({ handler: (url) =>
      url.pathname.endsWith('/me/reports') ? success([data], 1) : success(data),
    });
    render(<MyReportsPage client={client} initialReportId={reportId} />);
    await screen.findByText(seller ? 'Báo cáo nhắm vào bạn' : 'Bạn đã gửi');
    const detail = await screen.findByRole('region', { name: 'Chi tiết báo cáo' });
    await within(detail).findByText(report.description);
    const link = within(detail).queryByRole('link', { name: 'Giải trình báo cáo' });
    if (seller) expect(link).toHaveAttribute('href', `/reports/${reportId}`);
    else expect(link).not.toBeInTheDocument();
    act(() => client.clearSession());
  });

  it('opens the Admin report selected by a notification even when it is outside the queue page', async () => {
    const { client } = await session({ role: 'ADMIN', handler: (url) =>
      url.pathname.endsWith(`/admin/reports/${reportId}`) ? success(report) : success([], 1, 0),
    });
    render(<AdminReportsPage client={client} initialReportId={reportId} />);
    await screen.findByText(report.description);
    const evidence = within(screen.getByRole('region', { name: 'Chứng cứ của người bán' }));
    expect(evidence.getByText('Chưa có tệp chứng cứ đính kèm.')).toBeInTheDocument();
    act(() => client.clearSession());
  });

  it('GAP-06: lists seller evidences on Admin report detail, previews images in modal, and downloads via Bearer endpoint', async () => {
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const createUrlSpy = vi.fn(() => 'blob:mock-evidence');
    const revokeUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: createUrlSpy });
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeUrlSpy });
    const requestedUrls: string[] = [];

    const reportWithEvidences = {
      ...report,
      status: 'UNDER_REVIEW',
      sellerResponse: 'Em đính kèm ảnh hóa đơn thật.',
      sellerEvidences: [
        {
          index: 0,
          fileName: 'proof-1.png',
          mimeType: 'image/png',
          downloadUrl: `/api/v1/admin/reports/${reportId}/evidences/0`,
        },
        {
          index: 1,
          fileName: 'receipt.pdf',
          mimeType: 'application/pdf',
          downloadUrl: `/api/v1/admin/reports/${reportId}/evidences/1`,
        },
      ],
    };

    try {
      const { client } = await session({
        role: 'ADMIN',
        handler: (url) => {
          requestedUrls.push(`${url.pathname}${url.search}`);
          if (url.pathname.endsWith(`/admin/reports/${reportId}/evidences/0`)) {
            return new Response(new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' }), {
              status: 200,
              headers: { 'Content-Type': 'image/png' },
            });
          }
          if (url.pathname.endsWith(`/admin/reports/${reportId}/evidences/1`)) {
            return new Response(new Blob(['%PDF-1.4'], { type: 'application/pdf' }), {
              status: 200,
              headers: { 'Content-Type': 'application/pdf' },
            });
          }
          if (url.pathname.endsWith(`/admin/reports/${reportId}`)) {
            return success(reportWithEvidences);
          }
          return success([report], 1, 1);
        },
      });

      render(<AdminReportsPage client={client} initialReportId={reportId} />);
      await screen.findByText('proof-1.png');
      expect(screen.getByText('receipt.pdf')).toBeInTheDocument();

      const viewButtons = screen.getAllByRole('button', { name: 'Xem' });
      fireEvent.click(viewButtons[0]);
      const dialog = await screen.findByRole('dialog', { name: 'Xem trước chứng cứ proof-1.png' });
      expect(within(dialog).getByRole('img', { name: 'Chứng cứ proof-1.png' })).toHaveAttribute('src', 'blob:mock-evidence');

      fireEvent.click(within(dialog).getByRole('button', { name: 'Đóng' }));
      expect(screen.queryByRole('dialog', { name: 'Xem trước chứng cứ proof-1.png' })).not.toBeInTheDocument();
      expect(revokeUrlSpy).toHaveBeenCalledWith('blob:mock-evidence');

      const downloadButtons = screen.getAllByRole('button', { name: 'Tải xuống' });
      fireEvent.click(downloadButtons[1]);
      await waitFor(() => {
        expect(requestedUrls).toContain(`/api/v1/admin/reports/${reportId}/evidences/1`);
      });
      expect(requestedUrls).toContain(`/api/v1/admin/reports/${reportId}/evidences/0?disposition=inline`);

      act(() => client.clearSession());
    } finally {
      Object.defineProperty(URL, 'createObjectURL', { configurable: true, writable: true, value: originalCreate });
      Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: originalRevoke });
    }
  });
});

describe('GAP-06 evidence UI preparation', () => {
  const files = [
    { id: 'image', name: 'Chung-cu-san-pham.png', format: 'PNG', sizeBytes: 1024, canPreview: true },
    { id: 'document', name: 'Giai-trinh-chi-tiet.pdf', format: 'PDF', sizeBytes: 5 * 1024 * 1024, canPreview: true },
  ];

  it('distinguishes loading, a confirmed empty list and a list error with retry', () => {
    const retry = vi.fn();
    const view = render(<ReportEvidencePanel state={{ kind: 'loading' }} />);
    expect(screen.getByRole('region', { name: 'Chứng cứ giải trình' })).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status')).toHaveTextContent('Đang tải danh sách chứng cứ…');

    view.rerender(<ReportEvidencePanel state={{ kind: 'ready', files: [] }} />);
    expect(screen.getByText('Người bán không đính kèm tệp chứng cứ.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    view.rerender(<ReportEvidencePanel state={{ kind: 'error', message: 'Không tải được danh sách.' }} onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Không tải được danh sách.');
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại danh sách' }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it('displays file metadata, delegates view/download and prevents duplicate actions while pending', async () => {
    let finishDownload!: () => void;
    const download = new Promise<void>((resolve) => { finishDownload = resolve; });
    const onAction = vi.fn().mockResolvedValueOnce(undefined).mockReturnValueOnce(download);
    render(<ReportEvidencePanel state={{ kind: 'ready', files }} onAction={onAction} />);
    expect(screen.getByText('PNG · 1 KB')).toBeInTheDocument();
    expect(screen.getByText('PDF · 5 MB')).toBeInTheDocument();
    const viewImage = screen.getByRole('button', { name: `Xem tệp ${files[0].name}` });
    viewImage.focus();
    expect(viewImage).toHaveFocus();
    fireEvent.click(viewImage);
    await waitFor(() => expect(viewImage).toBeEnabled());
    expect(onAction).toHaveBeenNthCalledWith(1, 'image', 'view', expect.any(AbortSignal));

    const downloadPdf = screen.getByRole('button', { name: `Tải xuống ${files[1].name}` });
    fireEvent.click(downloadPdf);
    expect(downloadPdf).toBeDisabled();
    expect(viewImage).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Đang xử lý tệp chứng cứ…');
    fireEvent.click(downloadPdf);
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(onAction).toHaveBeenNthCalledWith(2, 'document', 'download', expect.any(AbortSignal));
    await act(async () => { finishDownload(); await download; });
    expect(downloadPdf).toBeEnabled();
  });

  it('keeps file actions disabled until a handler is connected', () => {
    render(<ReportEvidencePanel state={{ kind: 'ready', files }} />);
    for (const button of screen.getAllByRole('button')) expect(button).toBeDisabled();
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it('retries a failed action using the same file and clears the error on success', async () => {
    const onAction = vi.fn()
      .mockRejectedValueOnce(new ApiError('Server error', 500, 'SERVER_ERROR'))
      .mockResolvedValueOnce(undefined);
    render(<ReportEvidencePanel state={{ kind: 'ready', files }} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: `Tải xuống ${files[1].name}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Không thể truy cập tệp chứng cứ. Vui lòng thử lại.');
    fireEvent.click(screen.getByRole('button', { name: 'Thử lại tệp' }));
    await waitFor(() => expect(screen.queryByRole('status')).not.toBeInTheDocument());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onAction).toHaveBeenCalledTimes(2);
    expect(onAction).toHaveBeenLastCalledWith('document', 'download', expect.any(AbortSignal));
  });

  it.each([
    [401, 'Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại.'],
    [403, 'Bạn không có quyền truy cập tệp chứng cứ này.'],
    [404, 'Tệp chứng cứ không còn khả dụng.'],
  ] as const)('shows an actionable message for %s without offering an inappropriate retry', async (status, message) => {
    const onAction = vi.fn().mockRejectedValue(new ApiError('Private error', status, 'EVIDENCE_ERROR'));
    render(<ReportEvidencePanel state={{ kind: 'ready', files }} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: `Xem tệp ${files[0].name}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByRole('button', { name: 'Thử lại tệp' })).not.toBeInTheDocument();
  });

  it('aborts a pending action when the panel is removed', async () => {
    let reject!: (error: Error) => void;
    const pending = new Promise<void>((_resolve, fail) => { reject = fail; });
    const onAction = vi.fn((_id: string, _action: string, _signal: AbortSignal) => pending);
    const view = render(<ReportEvidencePanel state={{ kind: 'ready', files }} onAction={onAction} />);
    fireEvent.click(screen.getByRole('button', { name: `Xem tệp ${files[0].name}` }));
    const signal = onAction.mock.calls[0][2];
    expect(signal.aborted).toBe(false);
    view.unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => { reject(new Error('Aborted')); await pending.catch(() => undefined); });
  });

  it('does not show the Admin evidence area or request Admin reports for a regular user', async () => {
    const { client, transport } = await session({ handler: () => failure(403) });
    render(<AdminReportsPage client={client} initialReportId={reportId} />);
    expect(screen.getByText('Bạn không có quyền xử lý báo cáo.')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chứng cứ của người bán' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Chứng cứ giải trình' })).not.toBeInTheDocument();
    expect(transport.mock.calls.some(([url]) => url.includes('/admin/reports'))).toBe(false);
    act(() => client.clearSession());
  });
});
