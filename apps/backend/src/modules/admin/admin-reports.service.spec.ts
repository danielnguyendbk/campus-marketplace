import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PostgresService } from '../../database/postgres.service';
import { AdminReportsService } from './admin-reports.service';
import { AdminReportRow } from './admin-reports.types';
import { AdminReportsRepository } from './repositories/admin-reports.repository';

describe('AdminReportsService (CMP-20)', () => {
  let repo: jest.Mocked<AdminReportsRepository>;
  let service: AdminReportsService;

  const admin: AuthenticatedUser = {
    id: 'admin-1',
    schoolEmail: 'admin@ptithcm.edu.vn',
    role: 'ADMIN',
    verificationStatus: 'APPROVED',
  };

  const makeRow = (overrides: Partial<AdminReportRow> = {}): AdminReportRow => ({
    id: 'rep-1',
    buyer_id: 'buyer-1',
    seller_id: 'seller-1',
    post_id: 'post-1',
    reason_code: 'STALE_SOLD_POST',
    description: 'Người bán báo đã bán nhưng vẫn giữ bài.',
    status: 'UNDER_REVIEW',
    response_deadline_at: new Date('2026-12-05T10:00:00.000Z'),
    seller_response: 'Em quên đánh dấu đã bán ạ.',
    seller_responded_at: new Date('2026-12-03T12:00:00.000Z'),
    resolved_by: null,
    resolution_note: null,
    is_early_reviewed: false,
    created_at: new Date('2026-12-03T10:00:00.000Z'),
    resolved_at: null,
    ...overrides,
  });

  beforeEach(() => {
    repo = {
      listReports: jest.fn(),
      findReportById: jest.fn(),
      resolveReport: jest.fn(),
      insertAuditLog: jest.fn(),
      insertNotification: jest.fn(),
    } as unknown as jest.Mocked<AdminReportsRepository>;

    const postgresMock = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (cb: (client: PoolClient) => Promise<unknown>) =>
          cb({} as PoolClient),
        ),
    } as unknown as PostgresService;

    service = new AdminReportsService(postgresMock, repo);
  });

  it('lists reports paginated and maps strictly to Report DTO without resolvedAt when unresolved', async () => {
    repo.listReports.mockResolvedValueOnce({
      total: 1,
      items: [makeRow()],
    });

    const page = await service.listReports({ page: 1, limit: 20, status: 'UNDER_REVIEW' });
    expect(page).toEqual({
      data: [
        {
          id: 'rep-1',
          postId: 'post-1',
          buyerId: 'buyer-1',
          sellerId: 'seller-1',
          reasonCode: 'STALE_SOLD_POST',
          description: 'Người bán báo đã bán nhưng vẫn giữ bài.',
          status: 'UNDER_REVIEW',
          responseDeadlineAt: '2026-12-05T10:00:00.000Z',
          sellerResponse: 'Em quên đánh dấu đã bán ạ.',
          createdAt: '2026-12-03T10:00:00.000Z',
          resolutionNote: null,
        },
      ],
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
    });
    expect('resolvedAt' in page.data[0]).toBe(false);
  });

  it('returns report detail or throws 404 when missing', async () => {
    repo.findReportById.mockResolvedValueOnce(
      makeRow({
        status: 'RESOLVED',
        resolution_note: 'Đã nhắc nhở và ẩn bài.',
        resolved_at: new Date('2026-12-04T09:00:00.000Z'),
      }),
    );

    const detail = await service.getReportById('rep-1');
    expect(detail.status).toBe('RESOLVED');
    expect(detail.resolvedAt).toBe('2026-12-04T09:00:00.000Z');
    expect(detail.resolutionNote).toBe('Đã nhắc nhở và ẩn bài.');

    repo.findReportById.mockResolvedValueOnce(null);
    await expect(service.getReportById('rep-missing')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('resolves UNDER_REVIEW report, writes audit log and notifies both buyer and seller', async () => {
    repo.findReportById.mockResolvedValueOnce(makeRow({ status: 'UNDER_REVIEW' }));
    repo.resolveReport.mockResolvedValueOnce(
      makeRow({
        status: 'RESOLVED',
        resolved_by: admin.id,
        resolution_note: 'Đã ẩn bài đăng vi phạm.',
        is_early_reviewed: false,
        resolved_at: new Date('2026-12-04T10:00:00.000Z'),
      }),
    );

    const result = await service.resolveReport(admin, 'rep-1', {
      decision: 'RESOLVED',
      resolutionNote: '  Đã ẩn bài đăng vi phạm.  ',
    });

    expect(result.status).toBe('RESOLVED');
    expect(result.resolvedAt).toBe('2026-12-04T10:00:00.000Z');
    expect(repo.resolveReport).toHaveBeenCalledWith(
      {
        reportId: 'rep-1',
        status: 'RESOLVED',
        resolvedBy: 'admin-1',
        resolutionNote: 'Đã ẩn bài đăng vi phạm.',
        isEarlyReviewed: false,
      },
      expect.anything(),
    );
    expect(repo.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'admin-1',
        action: 'ADMIN_RESOLVE_REPORT',
        targetId: 'rep-1',
        details: expect.objectContaining({
          previousStatus: 'UNDER_REVIEW',
          decision: 'RESOLVED',
          isEarlyReviewed: false,
        }),
      }),
      expect.anything(),
    );
    expect(repo.insertNotification).toHaveBeenCalledTimes(2);
  });

  it('allows resolving NO_RESPONSE or expired WAITING_SELLER_RESPONSE without earlyReviewReason', async () => {
    repo.findReportById.mockResolvedValueOnce(
      makeRow({ status: 'NO_RESPONSE', seller_response: null }),
    );
    repo.resolveReport.mockResolvedValueOnce(
      makeRow({
        status: 'DISMISSED',
        seller_response: null,
        resolution_note: 'Không đủ căn cứ xử phạt thêm.',
        resolved_at: new Date('2026-12-04T10:00:00.000Z'),
      }),
    );

    const dismissed = await service.resolveReport(admin, 'rep-1', {
      decision: 'DISMISSED',
      resolutionNote: 'Không đủ căn cứ xử phạt thêm.',
    });
    expect(dismissed.status).toBe('DISMISSED');

    const expiredDeadline = new Date(Date.now() - 60_000);
    repo.findReportById.mockResolvedValueOnce(
      makeRow({
        status: 'WAITING_SELLER_RESPONSE',
        response_deadline_at: expiredDeadline,
        seller_response: null,
      }),
    );
    repo.resolveReport.mockResolvedValueOnce(
      makeRow({
        status: 'RESOLVED',
        response_deadline_at: expiredDeadline,
        seller_response: null,
        resolution_note: 'Hết hạn phản hồi, xử lý theo quy định.',
        resolved_at: new Date('2026-12-04T10:05:00.000Z'),
      }),
    );

    const resolvedExpired = await service.resolveReport(admin, 'rep-1', {
      decision: 'RESOLVED',
      resolutionNote: 'Hết hạn phản hồi, xử lý theo quy định.',
    });
    expect(resolvedExpired.status).toBe('RESOLVED');
    expect(repo.resolveReport).toHaveBeenLastCalledWith(
      expect.objectContaining({ isEarlyReviewed: false }),
      expect.anything(),
    );
  });

  it('requires earlyReviewReason when WAITING_SELLER_RESPONSE is before deadline or SUBMITTED (BR-14)', async () => {
    const futureDeadline = new Date(Date.now() + 3_600_000);
    repo.findReportById.mockResolvedValueOnce(
      makeRow({
        status: 'WAITING_SELLER_RESPONSE',
        response_deadline_at: futureDeadline,
        seller_response: null,
      }),
    );

    await expect(
      service.resolveReport(admin, 'rep-1', {
        decision: 'RESOLVED',
        resolutionNote: 'Cần xử lý ngay',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    repo.findReportById.mockResolvedValueOnce(
      makeRow({
        status: 'SUBMITTED',
        response_deadline_at: futureDeadline,
        seller_response: null,
      }),
    );

    await expect(
      service.resolveReport(admin, 'rep-1', {
        decision: 'RESOLVED',
        resolutionNote: 'Cần xử lý ngay',
        earlyReviewReason: '   ',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('permits early review with earlyReviewReason and sets isEarlyReviewed = true in DB and audit log', async () => {
    const futureDeadline = new Date(Date.now() + 3_600_000);
    repo.findReportById.mockResolvedValueOnce(
      makeRow({
        status: 'WAITING_SELLER_RESPONSE',
        reason_code: 'INAPPROPRIATE_CONTENT',
        response_deadline_at: futureDeadline,
        seller_response: null,
      }),
    );
    repo.resolveReport.mockResolvedValueOnce(
      makeRow({
        status: 'RESOLVED',
        reason_code: 'INAPPROPRIATE_CONTENT',
        response_deadline_at: futureDeadline,
        seller_response: null,
        is_early_reviewed: true,
        resolution_note: 'Đã gỡ bài đăng nội dung cấm.',
        resolved_at: new Date('2026-12-04T10:10:00.000Z'),
      }),
    );

    const res = await service.resolveReport(admin, 'rep-1', {
      decision: 'RESOLVED',
      resolutionNote: 'Đã gỡ bài đăng nội dung cấm.',
      earlyReviewReason: 'Vi phạm nội dung nghiêm trọng, rõ ràng từ ảnh bài đăng.',
    });

    expect(res.status).toBe('RESOLVED');
    expect(repo.resolveReport).toHaveBeenCalledWith(
      expect.objectContaining({ isEarlyReviewed: true }),
      expect.anything(),
    );
    expect(repo.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'ADMIN_EARLY_RESOLVE_REPORT',
        details: expect.objectContaining({
          isEarlyReviewed: true,
          earlyReviewReason: 'Vi phạm nội dung nghiêm trọng, rõ ràng từ ảnh bài đăng.',
        }),
      }),
      expect.anything(),
    );
  });

  it('rejects whitespace-only resolutionNote and already-resolved reports (409)', async () => {
    await expect(
      service.resolveReport(admin, 'rep-1', {
        decision: 'RESOLVED',
        resolutionNote: '   ',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    repo.findReportById.mockResolvedValueOnce(makeRow({ status: 'RESOLVED' }));
    await expect(
      service.resolveReport(admin, 'rep-1', {
        decision: 'DISMISSED',
        resolutionNote: 'Thử sửa lại',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('PM-3: emits notification.created using actual DB notification IDs for buyer and seller', async () => {
    const realtimeMock = {
      emitReportUpdated: jest.fn(),
      emitNotificationCreated: jest.fn(),
    };
    const postgresMock = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (cb: (client: PoolClient) => Promise<unknown>) =>
          cb({} as PoolClient),
        ),
    } as unknown as PostgresService;
    const serviceWithRealtime = new AdminReportsService(
      postgresMock,
      repo,
      realtimeMock as never,
    );

    repo.findReportById.mockResolvedValueOnce(makeRow());
    repo.resolveReport.mockResolvedValueOnce(
      makeRow({
        status: 'RESOLVED',
        resolved_by: 'admin-1',
        resolution_note: 'Đã xử lý',
        resolved_at: new Date('2026-12-12T12:00:00.000Z'),
      }),
    );
    repo.insertNotification
      .mockResolvedValueOnce({
        id: 'notif-buyer-1',
        recipient_id: 'buyer-1',
        type: 'REPORT_RESOLVED',
        title: 'Kết quả xử lý báo cáo vi phạm',
        content: 'Báo cáo của bạn đã được xử lý.',
        reference_id: 'rep-1',
        is_read: false,
        created_at: new Date('2026-12-12T12:00:00.000Z'),
      })
      .mockResolvedValueOnce({
        id: 'notif-seller-1',
        recipient_id: 'seller-1',
        type: 'REPORT_RESOLVED',
        title: 'Kết quả xử lý báo cáo vi phạm',
        content: 'Báo cáo liên quan đến tin đăng của bạn đã được xử lý.',
        reference_id: 'rep-1',
        is_read: false,
        created_at: new Date('2026-12-12T12:00:00.000Z'),
      });

    await serviceWithRealtime.resolveReport(admin, 'rep-1', {
      decision: 'RESOLVED',
      resolutionNote: 'Đã xử lý',
    });

    expect(realtimeMock.emitNotificationCreated).toHaveBeenNthCalledWith(
      1,
      'buyer-1',
      expect.objectContaining({
        id: 'notif-buyer-1',
        referenceId: 'rep-1',
        userId: 'buyer-1',
      }),
    );
    expect(realtimeMock.emitNotificationCreated).toHaveBeenNthCalledWith(
      2,
      'seller-1',
      expect.objectContaining({
        id: 'notif-seller-1',
        referenceId: 'rep-1',
        userId: 'seller-1',
      }),
    );
  });

  it('exposes sellerEvidences metadata in getReportById and streams evidence with VIEW_REPORT_EVIDENCE audit', async () => {
    const sampleBuffer = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const evidenceStorageMock = {
      extractEvidenceMetadata: jest.fn().mockReturnValue([
        {
          index: 0,
          fileName: 'proof.png',
          mimeType: 'image/png',
          downloadUrl: '/api/v1/admin/reports/rep-1/evidences/0',
        },
      ]),
      readEvidence: jest.fn().mockResolvedValue({
        buffer: sampleBuffer,
        fileName: 'proof.png',
        mimeType: 'image/png',
      }),
    };

    const postgresMock = {
      withTransaction: jest
        .fn()
        .mockImplementation(async (cb: (client: PoolClient) => Promise<unknown>) =>
          cb({} as PoolClient),
        ),
    } as unknown as PostgresService;
    const serviceWithEvidence = new AdminReportsService(
      postgresMock,
      repo as never,
      undefined,
      evidenceStorageMock as never,
    );

    const rowWithEvidence = makeRow({
      seller_evidence_keys: ['report-evidences/rep-1/11111111-2222-4333-8444-555555555555_proof.png'],
    });
    repo.findReportById.mockResolvedValueOnce(rowWithEvidence);

    const detail = await serviceWithEvidence.getReportById('rep-1');
    expect(detail.sellerEvidences).toHaveLength(1);
    expect(detail.sellerEvidences[0]).toEqual({
      index: 0,
      fileName: 'proof.png',
      mimeType: 'image/png',
      downloadUrl: '/api/v1/admin/reports/rep-1/evidences/0',
    });

    repo.findReportById.mockResolvedValueOnce(rowWithEvidence);
    const file = await serviceWithEvidence.downloadReportEvidence(admin, 'rep-1', 0);
    expect(file.fileName).toBe('proof.png');
    expect(file.mimeType).toBe('image/png');
    expect(file.buffer.equals(sampleBuffer)).toBe(true);
    expect(repo.insertAuditLog).toHaveBeenCalledWith({
      actorId: 'admin-1',
      action: 'VIEW_REPORT_EVIDENCE',
      targetId: 'rep-1',
      details: expect.objectContaining({
        index: 0,
        fileName: 'proof.png',
        mimeType: 'image/png',
      }),
    });

    await expect(
      serviceWithEvidence.downloadReportEvidence(admin, 'rep-1', 5),
    ).rejects.toBeInstanceOf(BadRequestException);

    repo.findReportById.mockResolvedValueOnce(rowWithEvidence);
    await expect(
      serviceWithEvidence.downloadReportEvidence(admin, 'rep-1', 1),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

