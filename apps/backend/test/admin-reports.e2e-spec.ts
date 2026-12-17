import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AllExceptionsFilter } from '../src/common/filters/http-exception.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { createValidationPipe } from '../src/common/pipes/validation.pipe';
import { AuthConfig } from '../src/config/env.config';
import { DatabaseModule } from '../src/database/database.module';
import { PostgresService } from '../src/database/postgres.service';
import { AdminReportsModule } from '../src/modules/admin/admin-reports.module';
import { AdminReportRow, ReportStatus } from '../src/modules/admin/admin-reports.types';
import { AdminUserRow } from '../src/modules/admin/admin-users.types';
import { ReportEvidenceStorageService } from '../src/modules/reports/services/report-evidence-storage.service';
import { AuthModule } from '../src/modules/auth/auth.module';
import {
  ACCESS_TOKEN_JWT,
  AUTH_CONFIG,
  UserRole,
  VerificationStatus,
} from '../src/modules/auth/auth.types';
import { MailService } from '../src/modules/auth/mail/mail.service';
import { OtpRepository } from '../src/modules/auth/repositories/otp.repository';
import { UserRepository } from '../src/modules/auth/repositories/user.repository';

class InMemoryPostgresForAdminReports {
  public users = new Map<
    string,
    AdminUserRow & { province: string | null; deleted_at: Date | null }
  >();
  public reports = new Map<string, AdminReportRow>();
  public auditLogs: Array<{
    actor_id: string;
    action: string;
    target_type: string;
    target_id: string;
    details: Record<string, unknown>;
  }> = [];
  public notifications: Array<{
    recipient_id: string;
    type: string;
    title: string;
    content: string;
    reference_type: string;
    reference_id: string;
  }> = [];

  reset() {
    this.users.clear();
    this.reports.clear();
    this.auditLogs = [];
    this.notifications = [];
  }

  async withTransaction<T>(cb: (client: unknown) => Promise<T>): Promise<T> {
    return cb({ query: this.query.bind(this) });
  }

  private sortReports(items: AdminReportRow[]): AdminReportRow[] {
    const rank = (status: ReportStatus): number => {
      switch (status) {
        case 'UNDER_REVIEW':
          return 1;
        case 'NO_RESPONSE':
          return 2;
        case 'WAITING_SELLER_RESPONSE':
          return 3;
        case 'SUBMITTED':
          return 4;
        default:
          return 5;
      }
    };
    return [...items].sort((a, b) => {
      const rankDiff = rank(a.status) - rank(b.status);
      if (rankDiff !== 0) return rankDiff;
      const timeDiff = new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      if (timeDiff !== 0) return timeDiff;
      return b.id.localeCompare(a.id);
    });
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    const norm = sql.replace(/\s+/g, ' ').trim();

    if (norm.includes('FROM "users"') && norm.includes('WHERE "id" = $1 AND "deleted_at" IS NULL')) {
      const u = this.users.get(String(params[0]));
      if (!u || u.deleted_at) return { rows: [] };
      return { rows: [{ ...u, province: u.province }] };
    }

    if (norm.startsWith('SELECT COUNT(*)::text AS "total" FROM "reports"')) {
      const all = Array.from(this.reports.values());
      const filtered = params.length > 0 ? all.filter((r) => r.status === params[0]) : all;
      return { rows: [{ total: String(filtered.length) }] };
    }

    if (norm.includes('FROM "reports"') && norm.includes('ORDER BY CASE "status"')) {
      const all = Array.from(this.reports.values());
      const statusFilter = params.length === 3 ? (params[0] as ReportStatus) : undefined;
      const filtered = statusFilter ? all.filter((r) => r.status === statusFilter) : all;
      const sorted = this.sortReports(filtered);
      const limit = Number(params[params.length - 2]);
      const offset = Number(params[params.length - 1]);
      return { rows: sorted.slice(offset, offset + limit) };
    }

    if (norm.includes('FROM "reports" WHERE "id" = $1')) {
      const rep = this.reports.get(String(params[0]));
      return { rows: rep ? [{ ...rep }] : [] };
    }

    if (norm.startsWith('UPDATE "reports" SET "status" = $1')) {
      const reportId = String(params[4]);
      const rep = this.reports.get(reportId);
      if (!rep) return { rows: [] };
      rep.status = params[0] as ReportStatus;
      rep.resolved_by = String(params[1]);
      rep.resolution_note = String(params[2]);
      rep.is_early_reviewed = Boolean(params[3]);
      rep.resolved_at = new Date();
      return { rows: [{ ...rep }] };
    }

    if (norm.startsWith('INSERT INTO "audit_logs"')) {
      this.auditLogs.push({
        actor_id: String(params[0]),
        action: String(params[1]),
        target_type: 'REPORT',
        target_id: String(params[2]),
        details: JSON.parse(String(params[3])) as Record<string, unknown>,
      });
      return { rows: [] };
    }

    if (norm.startsWith('INSERT INTO "notifications"')) {
      const notif = {
        id: randomUUID(),
        recipient_id: String(params[0]),
        type: String(params[1]),
        title: String(params[2]),
        content: String(params[3]),
        reference_type: 'REPORT',
        reference_id: String(params[4]),
        is_read: false,
        created_at: new Date(),
      };
      this.notifications.push(notif);
      return { rows: [notif] };
    }

    return { rows: [] };
  }
}

describe('Admin Reports Moderation E2E (CMP-20)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  const fakeDb = new InMemoryPostgresForAdminReports();

  const adminId = randomUUID();
  const suspendedAdminId = randomUUID();
  const buyerId = randomUUID();
  const sellerId = randomUUID();
  const postId = randomUUID();

  const repUnderReviewId = randomUUID();
  const repNoResponseId = randomUUID();
  const repWaitingId = randomUUID();
  const repResolvedId = randomUUID();

  const testAuthConfig: AuthConfig = {
    jwtSecret: 'cmp20-e2e-jwt-secret-at-least-32-chars-long!!',
    jwtExpiresInSeconds: 3600,
    otpHashSecret: 'cmp20-e2e-otp-hash-secret-32-chars-long!!',
    otpTicketSecret: 'cmp20-e2e-otp-ticket-secret-32-chars!!',
    otpTtlSeconds: 600,
    otpMaxAttempts: 5,
    otpResendCooldownSeconds: 60,
    otpMaxPerHour: 5,
    allowedSchoolDomains: ['ptithcm.edu.vn'],
    bcryptSaltRounds: 4,
  };

  const signToken = (id: string, role: UserRole, verificationStatus: VerificationStatus) =>
    jwtService.sign({
      sub: id,
      email: `${id}@ptithcm.edu.vn`,
      role,
      verificationStatus,
      typ: 'access',
    });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [DatabaseModule, AuthModule, AdminReportsModule],
    })
      .overrideProvider(AUTH_CONFIG)
      .useValue(testAuthConfig)
      .overrideProvider(OtpRepository)
      .useValue({})
      .overrideProvider(UserRepository)
      .useValue({})
      .overrideProvider(MailService)
      .useValue({})
      .overrideProvider(PostgresService)
      .useValue(fakeDb)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());
    await app.init();

    jwtService = moduleFixture.get<JwtService>(ACCESS_TOKEN_JWT);
  });

  beforeEach(() => {
    fakeDb.reset();
    fakeDb.users.set(adminId, {
      id: adminId,
      school_email: 'admin@ptithcm.edu.vn',
      display_name: 'Admin PTIT',
      role: 'ADMIN',
      verification_status: 'APPROVED',
      reputation_score: '5.0',
      no_response_count: 0,
      province: 'TP. Hồ Chí Minh',
      deleted_at: null,
    });
    fakeDb.users.set(suspendedAdminId, {
      id: suspendedAdminId,
      school_email: 'suspended-admin@ptithcm.edu.vn',
      display_name: 'Suspended Admin',
      role: 'ADMIN',
      verification_status: 'SUSPENDED',
      reputation_score: '5.0',
      no_response_count: 0,
      province: null,
      deleted_at: null,
    });
    fakeDb.users.set(buyerId, {
      id: buyerId,
      school_email: 'buyer@ptithcm.edu.vn',
      display_name: 'Buyer 01',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: '5.0',
      no_response_count: 0,
      province: 'TP. Hồ Chí Minh',
      deleted_at: null,
    });
    fakeDb.users.set(sellerId, {
      id: sellerId,
      school_email: 'seller@ptithcm.edu.vn',
      display_name: 'Seller 01',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: '4.9',
      no_response_count: 1,
      province: 'TP. Hồ Chí Minh',
      deleted_at: null,
    });

    const now = Date.now();
    fakeDb.reports.set(repWaitingId, {
      id: repWaitingId,
      buyer_id: buyerId,
      seller_id: sellerId,
      post_id: postId,
      reason_code: 'INAPPROPRIATE_CONTENT',
      description: 'Nội dung phản cảm rõ ràng.',
      status: 'WAITING_SELLER_RESPONSE',
      response_deadline_at: new Date(now + 24 * 3600_000),
      seller_response: null,
      seller_responded_at: null,
      resolved_by: null,
      resolution_note: null,
      is_early_reviewed: false,
      created_at: new Date(now - 60_000),
      resolved_at: null,
    });
    fakeDb.reports.set(repNoResponseId, {
      id: repNoResponseId,
      buyer_id: buyerId,
      seller_id: sellerId,
      post_id: postId,
      reason_code: 'STALE_SOLD_POST',
      description: 'Tin đã bán nhưng vẫn để ACTIVE.',
      status: 'NO_RESPONSE',
      response_deadline_at: new Date(now - 3600_000),
      seller_response: null,
      seller_responded_at: null,
      resolved_by: null,
      resolution_note: null,
      is_early_reviewed: false,
      created_at: new Date(now - 50 * 3600_000),
      resolved_at: null,
    });
    fakeDb.reports.set(repUnderReviewId, {
      id: repUnderReviewId,
      buyer_id: buyerId,
      seller_id: sellerId,
      post_id: postId,
      reason_code: 'MISLEADING_INFO',
      description: 'Giá đăng khác thực tế trao đổi.',
      status: 'UNDER_REVIEW',
      response_deadline_at: new Date(now + 12 * 3600_000),
      seller_response: 'Em ghi nhầm giá khi tạo bài.',
      seller_responded_at: new Date(now - 1800_000),
      resolved_by: null,
      resolution_note: null,
      is_early_reviewed: false,
      created_at: new Date(now - 7200_000),
      resolved_at: null,
    });
    fakeDb.reports.set(repResolvedId, {
      id: repResolvedId,
      buyer_id: buyerId,
      seller_id: sellerId,
      post_id: postId,
      reason_code: 'OTHER',
      description: 'Báo cáo đã xử lý.',
      status: 'RESOLVED',
      response_deadline_at: new Date(now - 72 * 3600_000),
      seller_response: 'Đã chỉnh sửa.',
      seller_responded_at: new Date(now - 70 * 3600_000),
      resolved_by: adminId,
      resolution_note: 'Đã xử lý xong.',
      is_early_reviewed: false,
      created_at: new Date(now - 80 * 3600_000),
      resolved_at: new Date(now - 69 * 3600_000),
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('blocks guest (401), non-ADMIN USER (403), and SUSPENDED ADMIN (403 ACCOUNT_SUSPENDED)', async () => {
    const server = app.getHttpServer();
    await request(server).get('/api/v1/admin/reports').expect(401);

    const buyerToken = signToken(buyerId, 'USER', 'APPROVED');
    await request(server)
      .get('/api/v1/admin/reports')
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(403);
    await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(403);
    await request(server)
      .patch(`/api/v1/admin/reports/${repUnderReviewId}`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ decision: 'RESOLVED', resolutionNote: 'Unauthorized' })
      .expect(403);

    const suspendedAdminToken = signToken(suspendedAdminId, 'ADMIN', 'APPROVED');
    const suspendedRes = await request(server)
      .get('/api/v1/admin/reports')
      .set('Authorization', `Bearer ${suspendedAdminToken}`)
      .expect(403);
    expect(suspendedRes.body.error.code).toBe('ACCOUNT_SUSPENDED');
  });

  it('AC1: lists reports ordered by priority (UNDER_REVIEW, NO_RESPONSE first), supports filtering & detail view strictly matching Report schema', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');

    const listRes = await request(server)
      .get('/api/v1/admin/reports?page=1&limit=10')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(listRes.body.success).toBe(true);
    expect(listRes.body.meta).toEqual({ page: 1, limit: 10, total: 4, totalPages: 1 });
    expect(listRes.body.data.map((r: { status: string }) => r.status)).toEqual([
      'UNDER_REVIEW',
      'NO_RESPONSE',
      'WAITING_SELLER_RESPONSE',
      'RESOLVED',
    ]);

    expect(Object.keys(listRes.body.data[0]).sort()).toEqual([
      'buyerId',
      'createdAt',
      'description',
      'id',
      'postId',
      'reasonCode',
      'resolutionNote',
      'responseDeadlineAt',
      'sellerId',
      'sellerResponse',
      'status',
    ]);

    const filteredRes = await request(server)
      .get('/api/v1/admin/reports?status=NO_RESPONSE')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(filteredRes.body.data).toHaveLength(1);
    expect(filteredRes.body.data[0].id).toBe(repNoResponseId);

    const detailRes = await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(detailRes.body.data.id).toBe(repUnderReviewId);
    expect(detailRes.body.data.sellerResponse).toBe('Em ghi nhầm giá khi tạo bài.');

    await request(server)
      .get('/api/v1/admin/reports/not-a-uuid')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);

    await request(server)
      .get(`/api/v1/admin/reports/${randomUUID()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });

  it('AC2/AC3/AC5: resolves UNDER_REVIEW and dismisses NO_RESPONSE reports, persisting resolvedAt, audit_logs, and notifications', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');

    const resolveRes = await request(server)
      .patch(`/api/v1/admin/reports/${repUnderReviewId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'RESOLVED',
        resolutionNote: 'Đã yêu cầu người bán cập nhật đúng giá.',
      })
      .expect(200);

    expect(resolveRes.body.data.status).toBe('RESOLVED');
    expect(resolveRes.body.data.resolutionNote).toBe('Đã yêu cầu người bán cập nhật đúng giá.');
    expect(typeof resolveRes.body.data.resolvedAt).toBe('string');

    expect(fakeDb.auditLogs).toHaveLength(1);
    expect(fakeDb.auditLogs[0]).toMatchObject({
      actor_id: adminId,
      action: 'ADMIN_RESOLVE_REPORT',
      target_type: 'REPORT',
      target_id: repUnderReviewId,
      details: {
        previousStatus: 'UNDER_REVIEW',
        decision: 'RESOLVED',
        isEarlyReviewed: false,
      },
    });
    expect(fakeDb.notifications).toHaveLength(2);
    expect(fakeDb.notifications.map((n) => n.recipient_id).sort()).toEqual(
      [buyerId, sellerId].sort(),
    );

    const dismissRes = await request(server)
      .patch(`/api/v1/admin/reports/${repNoResponseId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'DISMISSED',
        resolutionNote: 'Tin đã được chủ bài tự đóng trước đó.',
      })
      .expect(200);

    expect(dismissRes.body.data.status).toBe('DISMISSED');
    expect(fakeDb.auditLogs[1].action).toBe('ADMIN_DISMISS_REPORT');
  });

  it('AC4: requires earlyReviewReason for WAITING_SELLER_RESPONSE before deadline and records early audit when provided', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');

    const missingReasonRes = await request(server)
      .patch(`/api/v1/admin/reports/${repWaitingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'RESOLVED',
        resolutionNote: 'Xử lý vi phạm nội dung.',
      })
      .expect(400);
    expect(missingReasonRes.body.error.code).toBe('EARLY_REVIEW_REASON_REQUIRED');

    const earlyRes = await request(server)
      .patch(`/api/v1/admin/reports/${repWaitingId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'RESOLVED',
        resolutionNote: 'Đã gỡ bài đăng vi phạm nghiêm trọng.',
        earlyReviewReason: 'Bài đăng chứa nội dung cấm rõ ràng, không thể chờ phản hồi.',
      })
      .expect(200);

    expect(earlyRes.body.data.status).toBe('RESOLVED');
    expect(fakeDb.reports.get(repWaitingId)?.is_early_reviewed).toBe(true);
    expect(fakeDb.auditLogs[0]).toMatchObject({
      action: 'ADMIN_EARLY_RESOLVE_REPORT',
      details: {
        isEarlyReviewed: true,
        earlyReviewReason: 'Bài đăng chứa nội dung cấm rõ ràng, không thể chờ phản hồi.',
      },
    });
  });

  it('rejects re-resolving finalized reports (409) and rejects unknown body fields (400)', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');

    const conflictRes = await request(server)
      .patch(`/api/v1/admin/reports/${repResolvedId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'DISMISSED',
        resolutionNote: 'Thử thay đổi kết quả đã xử lý.',
      })
      .expect(409);
    expect(conflictRes.body.error.code).toBe('REPORT_ALREADY_RESOLVED');

    await request(server)
      .patch(`/api/v1/admin/reports/${repUnderReviewId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        decision: 'RESOLVED',
        resolutionNote: 'Hợp lệ',
        extraField: 'not allowed',
      })
      .expect(400);
  });

  it('GAP-06 / SUP-07: exposes sellerEvidences on admin report detail, streams evidence with audit log, and blocks non-admin access', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');
    const buyerToken = signToken(buyerId, 'USER', 'APPROVED');
    const suspendedAdminToken = signToken(suspendedAdminId, 'ADMIN', 'APPROVED');
    const evidenceStorage = app.get(ReportEvidenceStorageService);
    const samplePng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    const rep = fakeDb.reports.get(repUnderReviewId)!;
    rep.seller_evidence_keys = [
      `report-evidences/${repUnderReviewId}/11111111-2222-4333-8444-555555555555_proof-1.png`,
      `report-evidences/${repUnderReviewId}/22222222-3333-4444-8555-666666666666_invoice.pdf`,
    ];

    const detailRes = await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(detailRes.body.data.sellerEvidences).toEqual([
      {
        index: 0,
        fileName: 'proof-1.png',
        mimeType: 'image/png',
        downloadUrl: `/api/v1/admin/reports/${repUnderReviewId}/evidences/0`,
      },
      {
        index: 1,
        fileName: 'invoice.pdf',
        mimeType: 'application/pdf',
        downloadUrl: `/api/v1/admin/reports/${repUnderReviewId}/evidences/1`,
      },
    ]);

    await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}/evidences/0`)
      .expect(401);
    await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}/evidences/0`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(403);
    await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}/evidences/0`)
      .set('Authorization', `Bearer ${suspendedAdminToken}`)
      .expect(403);

    const readSpy = jest.spyOn(evidenceStorage, 'readEvidence').mockResolvedValueOnce({
      buffer: samplePng,
      fileName: 'proof-1.png',
      mimeType: 'image/png',
    });

    const downloadRes = await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}/evidences/0?disposition=inline`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(downloadRes.headers['content-type']).toContain('image/png');
    expect(downloadRes.headers['content-disposition']).toBe('inline; filename="proof-1.png"');
    expect(downloadRes.headers['x-content-type-options']).toBe('nosniff');
    expect(downloadRes.headers['cache-control']).toContain('no-store');
    expect(Buffer.from(downloadRes.body).equals(samplePng)).toBe(true);
    expect(fakeDb.auditLogs).toContainEqual(
      expect.objectContaining({
        actor_id: adminId,
        action: 'VIEW_REPORT_EVIDENCE',
        target_id: repUnderReviewId,
        details: expect.objectContaining({
          index: 0,
          fileName: 'proof-1.png',
          mimeType: 'image/png',
        }),
      }),
    );

    readSpy.mockRestore();

    await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}/evidences/not-a-number`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
    await request(server)
      .get(`/api/v1/admin/reports/${repUnderReviewId}/evidences/4`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);
  });
});

