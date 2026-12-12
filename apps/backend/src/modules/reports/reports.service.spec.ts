import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { PoolClient } from 'pg';
import { AuthenticatedUser } from '../../common/auth/authenticated-user.interface';
import { PostgresService } from '../../database/postgres.service';
import { ReportsService } from './reports.service';
import { ReportRow } from './reports.types';
import { ReportsRepository } from './repositories/reports.repository';
import { ReportEvidenceStorageService } from './services/report-evidence-storage.service';

describe('ReportsService', () => {
  const clientMock = {} as PoolClient;
  const withTransactionMock = jest.fn(
    async (cb: (client: PoolClient) => Promise<unknown>) => cb(clientMock),
  );
  const postgresMock = {
    withTransaction: withTransactionMock,
  } as unknown as PostgresService;

  const repoMock = {
    findPostForReport: jest.fn(),
    checkInteractionEligibility: jest.fn(),
    hasActiveReportForBuyerAndPost: jest.fn(),
    getResponseDeadlineHours: jest.fn(),
    insertReport: jest.fn(),
    findMyReportsPaginated: jest.fn(),
    findReportById: jest.fn(),
    submitSellerResponse: jest.fn(),
    findActiveAdminIds: jest.fn(),
    insertNotification: jest.fn(),
    insertAuditLog: jest.fn(),
  } as unknown as jest.Mocked<ReportsRepository>;

  const evidenceStorageMock = {
    validateFiles: jest.fn(),
    saveEvidences: jest.fn().mockResolvedValue([]),
    deleteEvidence: jest.fn().mockResolvedValue(true),
  } as unknown as jest.Mocked<ReportEvidenceStorageService>;

  const service = new ReportsService(
    postgresMock,
    repoMock,
    evidenceStorageMock,
  );

  const buyerUser: AuthenticatedUser = {
    id: 'buyer-1',
    schoolEmail: 'buyer@ptithcm.edu.vn',
    role: 'USER',
    verificationStatus: 'APPROVED',
  };

  const sellerUser: AuthenticatedUser = {
    id: 'seller-1',
    schoolEmail: 'seller@ptithcm.edu.vn',
    role: 'USER',
    verificationStatus: 'APPROVED',
  };

  const adminUser: AuthenticatedUser = {
    id: 'admin-1',
    schoolEmail: 'admin@ptithcm.edu.vn',
    role: 'ADMIN',
    verificationStatus: 'APPROVED',
  };

  const baseCreatedRow: ReportRow = {
    id: 'report-1',
    buyer_id: 'buyer-1',
    seller_id: 'seller-1',
    post_id: 'post-sell-1',
    reason_code: 'MISLEADING_INFO',
    description: 'Giá khác lúc hẹn',
    status: 'WAITING_SELLER_RESPONSE',
    response_deadline_at: new Date('2026-12-04T12:00:00.000Z'),
    seller_response: null,
    seller_responded_at: null,
    resolved_by: null,
    resolution_note: null,
    is_early_reviewed: false,
    reputation_event_id: null,
    created_at: new Date('2026-12-02T12:00:00.000Z'),
    resolved_at: null,
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rejects ADMIN from submitting buyer report with 403 and rejects whitespace description with 400', async () => {
    await expect(
      service.createReport(adminUser, {
        postId: 'post-sell-1',
        reasonCode: 'OTHER',
        description: 'Nội dung test',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.createReport(buyerUser, {
        postId: 'post-sell-1',
        reasonCode: 'OTHER',
        description: '    ',
      }),
    ).rejects.toThrow(BadRequestException);
    expect(withTransactionMock).not.toHaveBeenCalled();
  });

  it('validates post existence (404), BUY_REQUEST rejection (422), and self-report prevention (422)', async () => {
    repoMock.findPostForReport.mockResolvedValueOnce(null);
    await expect(
      service.createReport(buyerUser, {
        postId: 'missing-post',
        reasonCode: 'OTHER',
        description: 'Không tồn tại',
      }),
    ).rejects.toThrow(NotFoundException);

    repoMock.findPostForReport.mockResolvedValueOnce({
      id: 'post-buy-1',
      owner_id: 'seller-1',
      post_type: 'BUY_REQUEST',
      title: 'Cần mua sách',
      status: 'ACTIVE',
    });
    await expect(
      service.createReport(buyerUser, {
        postId: 'post-buy-1',
        reasonCode: 'OTHER',
        description: 'Sai loại bài',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    repoMock.findPostForReport.mockResolvedValueOnce({
      id: 'post-own',
      owner_id: 'buyer-1',
      post_type: 'SELL',
      title: 'Bán sách',
      status: 'ACTIVE',
    });
    await expect(
      service.createReport(buyerUser, {
        postId: 'post-own',
        reasonCode: 'OTHER',
        description: 'Tự báo cáo',
      }),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('blocks uninteracted buyer (422 INTERACTION_REQUIRED) and hides un-interacted HIDDEN post (404 POST_NOT_FOUND)', async () => {
    repoMock.findPostForReport.mockResolvedValueOnce({
      id: 'post-sell-1',
      owner_id: 'seller-1',
      post_type: 'SELL',
      title: 'Bán máy tính',
      status: 'ACTIVE',
    });
    repoMock.checkInteractionEligibility.mockResolvedValueOnce({
      has_valid_chat: false,
      has_phone_reveal: false,
    });

    await expect(
      service.createReport(buyerUser, {
        postId: 'post-sell-1',
        reasonCode: 'MISLEADING_INFO',
        description: 'Chưa tương tác',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    repoMock.findPostForReport.mockResolvedValueOnce({
      id: 'post-hidden',
      owner_id: 'seller-1',
      post_type: 'SELL',
      title: 'Bài ẩn',
      status: 'HIDDEN',
    });
    repoMock.checkInteractionEligibility.mockResolvedValueOnce({
      has_valid_chat: false,
      has_phone_reveal: false,
    });

    await expect(
      service.createReport(buyerUser, {
        postId: 'post-hidden',
        reasonCode: 'MISLEADING_INFO',
        description: 'Bài ẩn chưa tương tác',
      }),
    ).rejects.toThrow(NotFoundException);
  });

  it('rejects duplicate active report via pre-check and DB unique violation 23505 (409)', async () => {
    repoMock.findPostForReport.mockResolvedValue({
      id: 'post-sell-1',
      owner_id: 'seller-1',
      post_type: 'SELL',
      title: 'Bán giáo trình',
      status: 'ACTIVE',
    });
    repoMock.checkInteractionEligibility.mockResolvedValue({
      has_valid_chat: true,
      has_phone_reveal: false,
    });

    repoMock.hasActiveReportForBuyerAndPost.mockResolvedValueOnce(true);
    await expect(
      service.createReport(buyerUser, {
        postId: 'post-sell-1',
        reasonCode: 'STALE_SOLD_POST',
        description: 'Báo cáo trùng',
      }),
    ).rejects.toThrow(ConflictException);

    repoMock.hasActiveReportForBuyerAndPost.mockResolvedValueOnce(false);
    repoMock.getResponseDeadlineHours.mockResolvedValueOnce(48);
    repoMock.insertReport.mockRejectedValueOnce({ code: '23505' });

    await expect(
      service.createReport(buyerUser, {
        postId: 'post-sell-1',
        reasonCode: 'STALE_SOLD_POST',
        description: 'Race condition duplicate',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('creates report in WAITING_SELLER_RESPONSE with notification, audit log, and strict DTO', async () => {
    repoMock.findPostForReport.mockResolvedValueOnce({
      id: 'post-sell-1',
      owner_id: 'seller-1',
      post_type: 'SELL',
      title: 'Bán giáo trình',
      status: 'ACTIVE',
    });
    repoMock.checkInteractionEligibility.mockResolvedValueOnce({
      has_valid_chat: false,
      has_phone_reveal: true,
    });
    repoMock.hasActiveReportForBuyerAndPost.mockResolvedValueOnce(false);
    repoMock.getResponseDeadlineHours.mockResolvedValueOnce(48);
    repoMock.insertReport.mockResolvedValueOnce(baseCreatedRow);

    const dto = await service.createReport(buyerUser, {
      postId: 'post-sell-1',
      reasonCode: 'MISLEADING_INFO',
      description: '  Giá khác lúc hẹn  ',
    });

    expect(repoMock.insertReport).toHaveBeenCalledWith(
      {
        buyerId: 'buyer-1',
        sellerId: 'seller-1',
        postId: 'post-sell-1',
        reasonCode: 'MISLEADING_INFO',
        description: 'Giá khác lúc hẹn',
        status: 'WAITING_SELLER_RESPONSE',
        deadlineHours: 48,
      },
      clientMock,
    );
    expect(repoMock.insertNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        recipientId: 'seller-1',
        type: 'REPORT_CREATED',
        referenceId: 'report-1',
      }),
      clientMock,
    );
    expect(repoMock.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'buyer-1',
        action: 'REPORT_CREATED',
        targetId: 'report-1',
        details: expect.objectContaining({
          interactionEvidence: 'PHONE_REVEAL',
          deadlineHours: 48,
        }),
      }),
      clientMock,
    );
    expect(dto).toEqual({
      id: 'report-1',
      postId: 'post-sell-1',
      buyerId: 'buyer-1',
      sellerId: 'seller-1',
      reasonCode: 'MISLEADING_INFO',
      description: 'Giá khác lúc hẹn',
      status: 'WAITING_SELLER_RESPONSE',
      responseDeadlineAt: '2026-12-04T12:00:00.000Z',
      createdAt: '2026-12-02T12:00:00.000Z',
    });
    expect('resolvedAt' in dto).toBe(false);
  });

  it('lists buyer reports in getMyReports and enforces party access on getReportById', async () => {
    repoMock.findMyReportsPaginated.mockResolvedValueOnce({
      rows: [baseCreatedRow],
      total: 1,
    });

    const page = await service.getMyReports(buyerUser, { page: 1, limit: 10 });
    expect(page.meta).toEqual({ page: 1, limit: 10, total: 1, totalPages: 1 });
    expect(page.data).toHaveLength(1);

    await expect(service.getMyReports(adminUser, {})).rejects.toThrow(
      ForbiddenException,
    );

    repoMock.findReportById.mockResolvedValueOnce(null);
    await expect(
      service.getReportById('missing-report', buyerUser),
    ).rejects.toThrow(NotFoundException);

    repoMock.findReportById.mockResolvedValueOnce(baseCreatedRow);
    await expect(
      service.getReportById('report-1', sellerUser),
    ).resolves.toMatchObject({ id: 'report-1' });

    repoMock.findReportById.mockResolvedValueOnce(baseCreatedRow);
    await expect(
      service.getReportById('report-1', {
        ...buyerUser,
        id: 'stranger-1',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('submits seller response within deadline, notifies admins, and blocks non-seller/expired/wrong-status', async () => {
    const futureDeadline = new Date(Date.now() + 3600_000);
    const activeReport: ReportRow = {
      ...baseCreatedRow,
      response_deadline_at: futureDeadline,
    };
    const updatedReport: ReportRow = {
      ...activeReport,
      status: 'UNDER_REVIEW',
      seller_response: 'Sản phẩm vẫn còn và đúng mô tả',
      seller_evidence_keys: ['report-evidences/report-1/proof.jpg'],
      seller_responded_at: new Date(),
    };

    const fakeFile = {
      originalname: 'proof.jpg',
      mimetype: 'image/jpeg',
      size: 1024,
      buffer: Buffer.from([1, 2, 3]),
    } as Express.Multer.File;

    evidenceStorageMock.saveEvidences.mockResolvedValueOnce([
      'report-evidences/report-1/proof.jpg',
    ]);
    repoMock.findReportById
      .mockResolvedValueOnce(activeReport)
      .mockResolvedValueOnce(activeReport);
    repoMock.submitSellerResponse.mockResolvedValueOnce(updatedReport);
    repoMock.findActiveAdminIds.mockResolvedValueOnce(['admin-1', 'admin-2']);

    const res = await service.submitSellerResponse(
      'report-1',
      sellerUser,
      { response: '  Sản phẩm vẫn còn và đúng mô tả  ' },
      [fakeFile],
    );

    expect(evidenceStorageMock.validateFiles).toHaveBeenCalledWith([fakeFile]);
    expect(evidenceStorageMock.saveEvidences).toHaveBeenCalledWith('report-1', [
      fakeFile,
    ]);
    expect(res.status).toBe('UNDER_REVIEW');
    expect(res.sellerResponse).toBe('Sản phẩm vẫn còn và đúng mô tả');
    expect('sellerEvidenceKeys' in res).toBe(false);
    expect(repoMock.insertNotification).toHaveBeenCalledTimes(2);
    expect(repoMock.insertAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        actorId: 'seller-1',
        action: 'REPORT_SELLER_RESPONDED',
        targetId: 'report-1',
        details: expect.objectContaining({
          evidenceCount: 1,
        }),
      }),
      clientMock,
    );

    // Non-seller rejected before saving any evidence file
    repoMock.findReportById.mockResolvedValueOnce(activeReport);
    await expect(
      service.submitSellerResponse('report-1', buyerUser, {
        response: 'Not seller',
      }),
    ).rejects.toThrow(ForbiddenException);

    // Wrong status rejected (409)
    repoMock.findReportById.mockResolvedValueOnce(updatedReport);
    await expect(
      service.submitSellerResponse('report-1', sellerUser, {
        response: 'Already under review',
      }),
    ).rejects.toThrow(ConflictException);

    // Expired deadline rejected (422)
    repoMock.findReportById.mockResolvedValueOnce({
      ...activeReport,
      response_deadline_at: new Date(Date.now() - 1000),
    });
    await expect(
      service.submitSellerResponse('report-1', sellerUser, {
        response: 'Too late',
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    // Rolls back saved evidence files when the row lost the race (409)
    evidenceStorageMock.saveEvidences.mockResolvedValueOnce([
      'report-evidences/report-1/rollback.pdf',
    ]);
    repoMock.findReportById
      .mockResolvedValueOnce(activeReport)
      .mockResolvedValueOnce(activeReport)
      .mockResolvedValueOnce({ ...activeReport, status: 'NO_RESPONSE' });
    repoMock.submitSellerResponse.mockResolvedValueOnce(null);

    await expect(
      service.submitSellerResponse(
        'report-1',
        sellerUser,
        { response: 'DB race conflict' },
        [fakeFile],
      ),
    ).rejects.toThrow(ConflictException);
    expect(evidenceStorageMock.deleteEvidence).toHaveBeenCalledWith(
      'report-evidences/report-1/rollback.pdf',
    );
  });

  it('maps a lost UPDATE race to 422 when the report is still WAITING_SELLER_RESPONSE', async () => {
    const futureDeadline = new Date(Date.now() + 3600_000);
    const activeReport: ReportRow = {
      ...baseCreatedRow,
      response_deadline_at: futureDeadline,
    };
    const fakeFile = {
      originalname: 'proof.jpg',
      mimetype: 'image/jpeg',
      size: 1024,
      buffer: Buffer.from([0xff, 0xd8, 0xff]),
    } as Express.Multer.File;

    evidenceStorageMock.saveEvidences.mockResolvedValueOnce([
      'report-evidences/report-1/late.pdf',
    ]);
    repoMock.findReportById
      .mockResolvedValueOnce(activeReport)
      .mockResolvedValueOnce(activeReport)
      .mockResolvedValueOnce({ ...activeReport, status: 'WAITING_SELLER_RESPONSE' });
    repoMock.submitSellerResponse.mockResolvedValueOnce(null);

    let caught: unknown;
    try {
      await service.submitSellerResponse(
        'report-1',
        sellerUser,
        { response: 'Quá hạn ở tầng SQL' },
        [fakeFile],
      );
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(UnprocessableEntityException);
    expect((caught as UnprocessableEntityException).getStatus()).toBe(422);
    expect((caught as UnprocessableEntityException).getResponse()).toEqual(
      expect.objectContaining({ code: 'SELLER_RESPONSE_DEADLINE_EXCEEDED' }),
    );
    expect(evidenceStorageMock.deleteEvidence).toHaveBeenCalledWith(
      'report-evidences/report-1/late.pdf',
    );
  });

  it('PM-3: emits notification.created using actual DB notification id (not reportId) on createReport & submitSellerResponse', async () => {
    const realtimeMock = {
      emitReportUpdated: jest.fn(),
      emitNotificationCreated: jest.fn(),
    };
    const serviceWithRealtime = new ReportsService(
      postgresMock,
      repoMock,
      evidenceStorageMock,
      realtimeMock as never,
    );

    const createdReport: ReportRow = {
      id: 'report-uuid-999',
      buyer_id: 'buyer-1',
      seller_id: 'seller-1',
      post_id: 'post-1',
      reason_code: 'STALE_SOLD_POST',
      description: 'Sản phẩm đã bán.',
      status: 'WAITING_SELLER_RESPONSE',
      response_deadline_at: new Date(Date.now() + 86400000),
      seller_response: null,
      seller_evidence_keys: [],
      seller_responded_at: null,
      resolved_by: null,
      resolution_note: null,
      is_early_reviewed: false,
      reputation_event_id: null,
      created_at: new Date('2026-12-12T10:00:00.000Z'),
      resolved_at: null,
    };

    repoMock.getResponseDeadlineHours.mockResolvedValueOnce(24);
    repoMock.findPostForReport.mockResolvedValueOnce({
      id: 'post-1',
      owner_id: 'seller-1',
      post_type: 'SELL',
      title: 'Sách cũ',
      status: 'ACTIVE',
    });
    repoMock.checkInteractionEligibility.mockResolvedValueOnce({
      has_valid_chat: true,
      has_phone_reveal: false,
    });
    repoMock.hasActiveReportForBuyerAndPost.mockResolvedValueOnce(false);
    repoMock.insertReport.mockResolvedValueOnce(createdReport);
    repoMock.insertNotification.mockResolvedValueOnce({
      id: 'notif-db-create-1',
      recipient_id: 'seller-1',
      type: 'REPORT_CREATED',
      title: 'Báo cáo mới',
      content: 'Nội dung thông báo',
      reference_id: 'report-uuid-999',
      is_read: false,
      created_at: new Date('2026-12-12T10:00:00.000Z'),
    });

    await serviceWithRealtime.createReport(buyerUser, {
      postId: 'post-1',
      reasonCode: 'STALE_SOLD_POST',
      description: 'Sản phẩm đã bán.',
    });

    expect(realtimeMock.emitNotificationCreated).toHaveBeenCalledWith(
      'seller-1',
      expect.objectContaining({
        id: 'notif-db-create-1',
        referenceId: 'report-uuid-999',
        userId: 'seller-1',
        type: 'REPORT_CREATED',
      }),
    );

    realtimeMock.emitNotificationCreated.mockClear();
    const updatedReport = { ...createdReport, status: 'UNDER_REVIEW' as const };
    repoMock.findReportById
      .mockResolvedValueOnce(createdReport)
      .mockResolvedValueOnce(createdReport);
    repoMock.submitSellerResponse.mockResolvedValueOnce(updatedReport);
    repoMock.findActiveAdminIds.mockResolvedValueOnce(['admin-1']);
    repoMock.insertNotification.mockResolvedValueOnce({
      id: 'notif-db-respond-1',
      recipient_id: 'admin-1',
      type: 'REPORT_SELLER_RESPONDED',
      title: 'Người bán đã phản hồi báo cáo',
      content: 'Giải trình mới',
      reference_id: 'report-uuid-999',
      is_read: false,
      created_at: new Date('2026-12-12T11:00:00.000Z'),
    });

    await serviceWithRealtime.submitSellerResponse(
      'report-uuid-999',
      sellerUser,
      { response: 'Tôi vẫn còn hàng.' },
      [],
    );

    expect(realtimeMock.emitNotificationCreated).toHaveBeenCalledWith(
      'admin-1',
      expect.objectContaining({
        id: 'notif-db-respond-1',
        referenceId: 'report-uuid-999',
        userId: 'admin-1',
        type: 'REPORT_SELLER_RESPONDED',
      }),
    );
  });
});
