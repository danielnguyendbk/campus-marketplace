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
import { AdminAuditLogsModule } from '../src/modules/admin/admin-audit-logs.module';
import { AdminAuditLogRow } from '../src/modules/admin/admin-audit-logs.types';
import { AdminReportsModule } from '../src/modules/admin/admin-reports.module';
import { AdminReportRow, ReportStatus } from '../src/modules/admin/admin-reports.types';
import { AdminUsersModule } from '../src/modules/admin/admin-users.module';
import { AdminUserRow } from '../src/modules/admin/admin-users.types';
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
import { CategoriesModule } from '../src/modules/categories/categories.module';
import { NotificationsModule } from '../src/modules/notifications/notifications.module';
import { NotificationRow } from '../src/modules/notifications/notifications.types';
import { PostsModule } from '../src/modules/posts/posts.module';
import { StorageModule } from '../src/common/storage/storage.module';

class InMemoryPostgresForAuditAndNotifications {
  public users = new Map<
    string,
    AdminUserRow & { province: string | null; deleted_at: Date | null }
  >();
  public posts = new Map<string, Record<string, unknown>>();
  public sellDetails = new Map<string, Record<string, unknown>>();
  public reports = new Map<string, AdminReportRow>();
  public auditLogs: AdminAuditLogRow[] = [];
  public notifications: NotificationRow[] = [];

  reset() {
    this.users.clear();
    this.posts.clear();
    this.sellDetails.clear();
    this.reports.clear();
    this.auditLogs = [];
    this.notifications = [];
  }

  async withTransaction<T>(cb: (client: unknown) => Promise<T>): Promise<T> {
    return cb({ query: this.query.bind(this) });
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    const norm = sql.replace(/\s+/g, ' ').trim();

    if (norm.includes('FROM "users"') && norm.includes('WHERE "id" = $1 AND "deleted_at" IS NULL')) {
      const u = this.users.get(String(params[0]));
      if (!u || u.deleted_at) return { rows: [] };
      return { rows: [{ ...u }] };
    }

    if (norm.startsWith('UPDATE "users" SET "verification_status" = $1')) {
      const u = this.users.get(String(params[1]));
      if (!u || u.deleted_at) return { rows: [] };
      u.verification_status = params[0] as VerificationStatus;
      return { rows: [{ ...u }] };
    }

    if (norm.includes('FROM "posts" p') && norm.includes('WHERE p."id" = $1')) {
      const post = this.posts.get(String(params[0]));
      if (!post || post.deleted_at) return { rows: [] };
      const owner = this.users.get(String(post.owner_id));
      const sell = this.sellDetails.get(String(post.id));
      return {
        rows: [
          {
            ...post,
            owner_display_name: owner?.display_name ?? 'Owner',
            owner_verification_status: owner?.verification_status ?? 'APPROVED',
            owner_reputation_score: Number(owner?.reputation_score ?? 5),
            owner_province: owner?.province ?? null,
            price: sell?.price ?? null,
            condition: sell?.condition ?? null,
            allow_phone_reveal: sell?.allow_phone_reveal ?? null,
            budget_min: null,
            budget_max: null,
          },
        ],
      };
    }

    if (norm.includes('FROM "post_images"') && norm.includes('WHERE "post_id" = $1')) {
      return { rows: [] };
    }

    if (norm.startsWith('UPDATE "posts" p SET')) {
      const post = this.posts.get(String(params[1]));
      if (!post || post.deleted_at) return { rows: [] };
      post.status = params[0];
      post.updated_at = new Date();
      return { rows: [{ ...post }] };
    }

    if (norm.includes('FROM "reports" WHERE "id" = $1')) {
      const rep = this.reports.get(String(params[0]));
      return { rows: rep ? [{ ...rep }] : [] };
    }

    if (norm.startsWith('UPDATE "reports" SET "status" = $1')) {
      const rep = this.reports.get(String(params[4]));
      if (!rep) return { rows: [] };
      rep.status = params[0] as ReportStatus;
      rep.resolved_by = String(params[1]);
      rep.resolution_note = String(params[2]);
      rep.is_early_reviewed = Boolean(params[3]);
      rep.resolved_at = new Date();
      return { rows: [{ ...rep }] };
    }

    if (norm.startsWith('INSERT INTO "audit_logs"')) {
      const isSystem = norm.includes(`VALUES ('SYSTEM', NULL`);
      if (isSystem) {
        this.auditLogs.push({
          id: randomUUID(),
          actor_type: 'SYSTEM',
          actor_id: null,
          action: String(params[0]),
          target_type: 'REPUTATION_EVENT',
          target_id: String(params[1]),
          details: JSON.parse(String(params[2])) as Record<string, unknown>,
          created_at: new Date(),
        });
      } else {
        const targetTypeMatch = norm.match(/, '([A-Za-z_]+)', \$\d+, \$\d+/);
        const targetType = targetTypeMatch ? targetTypeMatch[1] : 'UNKNOWN';
        this.auditLogs.push({
          id: randomUUID(),
          actor_type: 'USER',
          actor_id: String(params[0]),
          action: String(params[1]),
          target_type: targetType,
          target_id: String(params[2]),
          details: JSON.parse(String(params[3])) as Record<string, unknown>,
          created_at: new Date(),
        });
      }
      return { rows: [] };
    }

    if (norm.startsWith('INSERT INTO "notifications"')) {
      const referenceTypeMatch = norm.match(/'([A-Z_]+)', \$\d+\)/);
      this.notifications.push({
        id: randomUUID(),
        recipient_id: String(params[0]),
        type: String(params[1]),
        title: String(params[2]),
        content: String(params[3]),
        reference_type: referenceTypeMatch ? referenceTypeMatch[1] : null,
        reference_id: params[4] ? String(params[4]) : null,
        is_read: false,
        created_at: new Date(),
      });
      return { rows: [] };
    }

    if (norm.startsWith('SELECT COUNT(*)::text AS "total" FROM "audit_logs"')) {
      const filtered = this.filterAuditLogs(norm, params);
      return { rows: [{ total: String(filtered.length) }] };
    }

    if (norm.includes('FROM "audit_logs"') && norm.includes('ORDER BY "created_at" DESC')) {
      const filterParamCount =
        (norm.includes('LOWER("target_type") =') ? 1 : 0) +
        (norm.includes('"target_id" =') ? 1 : 0);
      const filtered = this.filterAuditLogs(norm, params.slice(0, filterParamCount));
      const sorted = [...filtered].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
      const limit = Number(params[params.length - 2]);
      const offset = Number(params[params.length - 1]);
      return { rows: sorted.slice(offset, offset + limit) };
    }

    if (norm.startsWith('SELECT COUNT(*)::text AS "total" FROM "notifications"')) {
      const filtered = this.filterNotifications(params);
      return { rows: [{ total: String(filtered.length) }] };
    }

    if (norm.includes('FROM "notifications"') && norm.includes('ORDER BY "created_at" DESC')) {
      const filterParams = norm.includes('"is_read"') ? params.slice(0, 2) : params.slice(0, 1);
      const filtered = this.filterNotifications(filterParams);
      const sorted = [...filtered].sort(
        (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
      );
      const limit = Number(params[params.length - 2]);
      const offset = Number(params[params.length - 1]);
      return { rows: sorted.slice(offset, offset + limit) };
    }

    if (norm.includes('FROM "notifications"') && norm.includes('WHERE "id" = $1')) {
      const found = this.notifications.find((n) => n.id === String(params[0]));
      return { rows: found ? [{ ...found }] : [] };
    }

    if (norm.startsWith('UPDATE "notifications" SET "is_read" = true')) {
      const found = this.notifications.find(
        (n) => n.id === String(params[0]) && n.recipient_id === String(params[1]),
      );
      if (!found) return { rows: [] };
      found.is_read = true;
      return { rows: [{ ...found }] };
    }

    return { rows: [] };
  }

  private filterAuditLogs(norm: string, params: unknown[]): AdminAuditLogRow[] {
    let items = [...this.auditLogs];
    let idx = 0;
    if (norm.includes('LOWER("target_type") =')) {
      const tType = String(params[idx++]).toLowerCase();
      items = items.filter((row) => row.target_type.toLowerCase() === tType);
    }
    if (norm.includes('"target_id" =')) {
      const tId = String(params[idx++]);
      items = items.filter((row) => row.target_id === tId);
    }
    return items;
  }

  private filterNotifications(params: unknown[]): NotificationRow[] {
    const recipientId = String(params[0]);
    let items = this.notifications.filter((n) => n.recipient_id === recipientId);
    if (params.length > 1 && typeof params[1] === 'boolean') {
      items = items.filter((n) => n.is_read === params[1]);
    }
    return items;
  }
}

describe('Audit Logs & Notifications E2E (CMP-25)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  const fakeDb = new InMemoryPostgresForAuditAndNotifications();

  const adminId = randomUUID();
  const sellerId = randomUUID();
  const buyerId = randomUUID();
  const pendingUserId = randomUUID();
  const suspendedUserId = randomUUID();
  const postId = randomUUID();
  const reportId = randomUUID();

  const testAuthConfig: AuthConfig = {
    jwtSecret: 'cmp25-e2e-jwt-secret-at-least-32-chars-long!!',
    jwtExpiresInSeconds: 3600,
    otpHashSecret: 'cmp25-e2e-otp-hash-secret-32-chars-long!!',
    otpTicketSecret: 'cmp25-e2e-otp-ticket-secret-32-chars!!',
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
      imports: [
        DatabaseModule,
        StorageModule,
        AuthModule,
        CategoriesModule,
        PostsModule,
        AdminUsersModule,
        AdminReportsModule,
        AdminAuditLogsModule,
        NotificationsModule,
      ],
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
    fakeDb.users.set(sellerId, {
      id: sellerId,
      school_email: 'seller@ptithcm.edu.vn',
      display_name: 'Seller 01',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: '5.0',
      no_response_count: 0,
      province: 'TP. Hồ Chí Minh',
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
    fakeDb.users.set(pendingUserId, {
      id: pendingUserId,
      school_email: 'pending@ptithcm.edu.vn',
      display_name: 'Pending 01',
      role: 'USER',
      verification_status: 'PENDING',
      reputation_score: '5.0',
      no_response_count: 0,
      province: null,
      deleted_at: null,
    });
    fakeDb.users.set(suspendedUserId, {
      id: suspendedUserId,
      school_email: 'suspended@ptithcm.edu.vn',
      display_name: 'Suspended 01',
      role: 'USER',
      verification_status: 'SUSPENDED',
      reputation_score: '4.8',
      no_response_count: 6,
      province: null,
      deleted_at: null,
    });

    const now = new Date();
    fakeDb.posts.set(postId, {
      id: postId,
      owner_id: sellerId,
      post_type: 'SELL',
      title: 'Giáo trình Cấu trúc dữ liệu',
      description: 'Sách mới',
      category_id: 'TEXTBOOK',
      province: 'TP. Hồ Chí Minh',
      status: 'ACTIVE',
      close_reason: null,
      ended_at: null,
      deleted_at: null,
      created_at: now,
      updated_at: now,
    });
    fakeDb.sellDetails.set(postId, {
      post_id: postId,
      price: '80000.00',
      condition: 'LIKE_NEW',
      allow_phone_reveal: true,
    });
    fakeDb.reports.set(reportId, {
      id: reportId,
      buyer_id: buyerId,
      seller_id: sellerId,
      post_id: postId,
      reason_code: 'MISLEADING_INFO',
      description: 'Mô tả chưa khớp tình trạng sách.',
      status: 'UNDER_REVIEW',
      response_deadline_at: new Date(Date.now() + 86_400_000),
      seller_response: 'Em đã bổ sung ảnh thật.',
      seller_responded_at: new Date(),
      resolved_by: null,
      resolution_note: null,
      is_early_reviewed: false,
      created_at: now,
      resolved_at: null,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('AC1 & AC3 & AC4: records AuditLog across account, post, report, and SYSTEM events; exposes GET /admin/audit-logs to ADMIN only', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');
    const sellerToken = signToken(sellerId, 'USER', 'APPROVED');

    // AC3: guest & regular USER must be rejected from /admin/audit-logs
    await request(server).get('/api/v1/admin/audit-logs').expect(401);
    await request(server)
      .get('/api/v1/admin/audit-logs')
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(403);

    // AC1: 1) Account decision (PENDING -> APPROVED)
    await request(server)
      .patch(`/api/v1/admin/users/${pendingUserId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verificationStatus: 'APPROVED', reason: 'Hồ sơ sinh viên hợp lệ' })
      .expect(200);

    // AC1: 2) Post lifecycle change (ACTIVE -> HIDDEN)
    await request(server)
      .post(`/api/v1/posts/${postId}/hide`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(200);

    // AC1: 3) Report resolution (UNDER_REVIEW -> RESOLVED)
    await request(server)
      .patch(`/api/v1/admin/reports/${reportId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'RESOLVED', resolutionNote: 'Đã nhắc nhở cập nhật mô tả.' })
      .expect(200);

    // AC4: 4) SYSTEM audit log entry (e.g. reputation deduction job)
    const repEventId = randomUUID();
    fakeDb.auditLogs.push({
      id: randomUUID(),
      actor_type: 'SYSTEM',
      actor_id: null,
      action: 'REPUTATION_DEDUCTED',
      target_type: 'REPUTATION_EVENT',
      target_id: repEventId,
      details: {
        sellerId,
        beforeScore: 5.0,
        afterScore: 4.9,
        delta: -0.1,
        token: 'must-be-sanitized',
      },
      created_at: new Date(Date.now() + 1000),
    });

    const auditRes = await request(server)
      .get('/api/v1/admin/audit-logs?page=1&limit=20')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(auditRes.body.success).toBe(true);
    expect(auditRes.body.meta).toEqual({ page: 1, limit: 20, total: 4, totalPages: 1 });

    const actions = auditRes.body.data.map((item: { action: string }) => item.action);
    expect(actions).toContain('ADMIN_APPROVE_OR_UNSUSPEND_USER');
    expect(actions).toContain('POST_HIDE');
    expect(actions).toContain('ADMIN_RESOLVE_REPORT');
    expect(actions).toContain('REPUTATION_DEDUCTED');

    // AC4: SYSTEM entry has actorType='SYSTEM', omits null actorId, and redacts sensitive detail keys
    const sysEntry = auditRes.body.data.find(
      (item: { action: string }) => item.action === 'REPUTATION_DEDUCTED',
    );
    expect(sysEntry.actorType).toBe('SYSTEM');
    expect('actorId' in sysEntry).toBe(false);
    expect(sysEntry.details).toEqual({
      sellerId,
      beforeScore: 5.0,
      afterScore: 4.9,
      delta: -0.1,
    });

    // Filtering by targetType + targetId works and validates UUID
    const postAuditRes = await request(server)
      .get(`/api/v1/admin/audit-logs?targetType=POST&targetId=${postId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(postAuditRes.body.data).toHaveLength(1);
    expect(postAuditRes.body.data[0].details).toMatchObject({
      previousStatus: 'ACTIVE',
      newStatus: 'HIDDEN',
    });

    await request(server)
      .get('/api/v1/admin/audit-logs?targetId=not-a-uuid')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });

  it('AC2: delivers notifications to eligible recipients, filters isRead, enforces ownership, and blocks guest/SUSPENDED', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');
    const buyerToken = signToken(buyerId, 'USER', 'APPROVED');
    const sellerToken = signToken(sellerId, 'USER', 'APPROVED');
    const pendingToken = signToken(pendingUserId, 'USER', 'PENDING');
    const suspendedToken = signToken(suspendedUserId, 'USER', 'SUSPENDED');

    await request(server).get('/api/v1/me/notifications').expect(401);
    const suspendedRes = await request(server)
      .get('/api/v1/me/notifications')
      .set('Authorization', `Bearer ${suspendedToken}`)
      .expect(403);
    expect(suspendedRes.body.error.code).toBe('ACCOUNT_SUSPENDED');

    // Trigger account status change notification for PENDING user (now APPROVED)
    await request(server)
      .patch(`/api/v1/admin/users/${pendingUserId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verificationStatus: 'APPROVED', reason: 'Đã xác minh thẻ SV' })
      .expect(200);

    // Trigger report decision notifications for buyer & seller
    await request(server)
      .patch(`/api/v1/admin/reports/${reportId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ decision: 'RESOLVED', resolutionNote: 'Đã xử lý.' })
      .expect(200);

    const pendingNotifs = await request(server)
      .get('/api/v1/me/notifications')
      .set('Authorization', `Bearer ${pendingToken}`)
      .expect(200);
    expect(pendingNotifs.body.data).toHaveLength(1);
    expect(pendingNotifs.body.data[0].type).toBe('ACCOUNT_STATUS_CHANGED');

    const buyerNotifs = await request(server)
      .get('/api/v1/me/notifications?isRead=false')
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);
    expect(buyerNotifs.body.data).toHaveLength(1);
    const buyerNotifId = buyerNotifs.body.data[0].id as string;
    expect(Object.keys(buyerNotifs.body.data[0]).sort()).toEqual([
      'content',
      'createdAt',
      'id',
      'isRead',
      'referenceId',
      'referenceType',
      'title',
      'type',
    ]);

    // Seller cannot mark buyer's notification as read (IDOR -> 403)
    await request(server)
      .patch(`/api/v1/me/notifications/${buyerNotifId}/read`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(403);

    // Buyer marks notification as read
    const readRes = await request(server)
      .patch(`/api/v1/me/notifications/${buyerNotifId}/read`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);
    expect(readRes.body.data.isRead).toBe(true);

    // Unread filter now returns 0, read filter returns 1
    const unreadAfter = await request(server)
      .get('/api/v1/me/notifications?isRead=false')
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);
    expect(unreadAfter.body.data).toHaveLength(0);

    const readAfter = await request(server)
      .get('/api/v1/me/notifications?isRead=true')
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);
    expect(readAfter.body.data).toHaveLength(1);

    // Invalid isRead query value, invalid UUID, and missing ID
    await request(server)
      .get('/api/v1/me/notifications?isRead=invalid')
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(400);
    await request(server)
      .patch('/api/v1/me/notifications/not-a-uuid/read')
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(400);
    await request(server)
      .patch(`/api/v1/me/notifications/${randomUUID()}/read`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(404);
  });
});

