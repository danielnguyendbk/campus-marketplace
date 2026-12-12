import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test, TestingModule } from '@nestjs/testing';
import { randomUUID } from 'crypto';
import request from 'supertest';
import { AllExceptionsFilter } from '../src/common/filters/http-exception.filter';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { createValidationPipe } from '../src/common/pipes/validation.pipe';
import { StorageModule } from '../src/common/storage/storage.module';
import { DatabaseModule } from '../src/database/database.module';
import { PostgresService } from '../src/database/postgres.service';
import { JobsModule } from '../src/jobs/jobs.module';
import { ReportDeadlineJob } from '../src/jobs/report-deadline.job';
import {
  ACCESS_TOKEN_JWT,
  UserRole,
  VerificationStatus,
} from '../src/modules/auth/auth.types';
import { CategoriesModule } from '../src/modules/categories/categories.module';
import { ChatModule } from '../src/modules/chat/chat.module';
import { PostsModule } from '../src/modules/posts/posts.module';
import { PostStatus, PostType } from '../src/modules/posts/posts.types';
import { ReportsModule } from '../src/modules/reports/reports.module';
import {
  ReportReasonCode,
  ReportRow,
} from '../src/modules/reports/reports.types';
import { REPORT_EVIDENCE_MAX_BYTES } from '../src/modules/reports/services/report-evidence-storage.service';
import { ReportStateMachine } from '../src/modules/reports/state/report-state-machine';

interface FakeUserRecord {
  id: string;
  school_email: string;
  display_name: string;
  phone_number: string | null;
  role: UserRole;
  verification_status: VerificationStatus;
  reputation_score: number;
  no_response_count: number;
  province: string | null;
  deleted_at: Date | null;
}

interface FakePostRecord {
  id: string;
  owner_id: string;
  post_type: PostType;
  title: string;
  description: string;
  category_id: string;
  province: string;
  status: PostStatus;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

class InMemoryPostgresForSellerResponse {
  public users = new Map<string, FakeUserRecord>();
  public posts = new Map<string, FakePostRecord>();
  public sellDetails = new Map<
    string,
    { post_id: string; price: string; condition: string; allow_phone_reveal: boolean }
  >();
  public phoneRevealEvents: Array<{
    id: string;
    viewer_id: string;
    post_id: string;
    seller_id: string;
    revealed_at: Date;
  }> = [];
  public reports: ReportRow[] = [];
  public systemConfigs = new Map<string, string>();
  public notifications: Array<{
    id: string;
    recipient_id: string;
    type: string;
    title: string;
    content: string;
    reference_type: string;
    reference_id: string;
    created_at: Date;
  }> = [];
  public auditLogs: Array<{
    id: string;
    actor_type: string;
    actor_id: string | null;
    action: string;
    target_type: string;
    target_id: string;
    details: Record<string, unknown>;
    created_at: Date;
  }> = [];

  seedUser(user: FakeUserRecord) {
    this.users.set(user.id, user);
  }

  seedPost(
    post: FakePostRecord,
    sellDetail?: { price: number; condition: string; allowPhoneReveal?: boolean },
  ) {
    this.posts.set(post.id, post);
    if (sellDetail) {
      this.sellDetails.set(post.id, {
        post_id: post.id,
        price: sellDetail.price.toFixed(2),
        condition: sellDetail.condition,
        allow_phone_reveal: sellDetail.allowPhoneReveal ?? true,
      });
    }
  }

  async withTransaction<T>(cb: (client: unknown) => Promise<T>): Promise<T> {
    return cb({ query: this.query.bind(this) });
  }

  async withAdvisoryLock<T>(
    _lockKey: number,
    callback: () => Promise<T>,
  ): Promise<{ acquired: boolean; result: T }> {
    return { acquired: true, result: await callback() };
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    if (normalized.startsWith('SELECT pg_try_advisory_lock')) {
      return { rows: [{ acquired: true }] };
    }
    if (normalized.startsWith('SELECT pg_advisory_unlock')) {
      return { rows: [{ unlocked: true }] };
    }

    if (
      normalized.includes('FROM "users"') &&
      normalized.includes('WHERE "id" = $1 AND "deleted_at" IS NULL')
    ) {
      const user = this.users.get(String(params[0]));
      return { rows: user && user.deleted_at === null ? [user] : [] };
    }

    if (
      normalized.includes('SELECT "id" FROM "users" WHERE "role" = \'ADMIN\'')
    ) {
      const admins = Array.from(this.users.values())
        .filter(
          (u) =>
            u.role === 'ADMIN' &&
            u.deleted_at === null &&
            u.verification_status !== 'SUSPENDED',
        )
        .map((u) => ({ id: u.id }));
      return { rows: admins };
    }

    if (normalized.startsWith('UPDATE "users" SET "no_response_count"')) {
      const seller = this.users.get(String(params[0]));
      if (seller && seller.deleted_at === null) {
        seller.no_response_count += 1;
      }
      return { rows: [] };
    }

    if (
      normalized.includes('FROM "posts" p') &&
      normalized.includes('u."phone_number"')
    ) {
      const post = this.posts.get(String(params[0]));
      if (!post || post.deleted_at !== null) return { rows: [] };
      const seller = this.users.get(post.owner_id);
      if (!seller || seller.deleted_at !== null) return { rows: [] };
      const sd = this.sellDetails.get(post.id);
      return {
        rows: [
          {
            id: post.id,
            seller_id: post.owner_id,
            post_type: post.post_type,
            status: post.status,
            allow_phone_reveal: sd ? sd.allow_phone_reveal : null,
            phone_number: seller.phone_number,
          },
        ],
      };
    }

    if (
      normalized.includes('FROM "posts" p') &&
      normalized.includes('WHERE p."id" = $1') &&
      normalized.includes('p."title"')
    ) {
      const post = this.posts.get(String(params[0]));
      if (!post || post.deleted_at !== null) return { rows: [] };
      const seller = this.users.get(post.owner_id);
      if (!seller || seller.deleted_at !== null) return { rows: [] };
      return {
        rows: [
          {
            id: post.id,
            owner_id: post.owner_id,
            post_type: post.post_type,
            title: post.title,
            status: post.status,
          },
        ],
      };
    }

    if (normalized.startsWith('INSERT INTO "phone_reveal_events"')) {
      const event = {
        id: randomUUID(),
        viewer_id: String(params[0]),
        post_id: String(params[1]),
        seller_id: String(params[2]),
        revealed_at: new Date(),
      };
      this.phoneRevealEvents.push(event);
      return { rows: [event] };
    }

    if (normalized.includes('AS "has_valid_chat"')) {
      const postId = String(params[0]);
      const buyerId = String(params[3]);
      const sellerId = String(params[4]);
      const hasPhoneReveal = this.phoneRevealEvents.some(
        (e) =>
          e.viewer_id === buyerId &&
          e.post_id === postId &&
          e.seller_id === sellerId,
      );
      return { rows: [{ has_valid_chat: false, has_phone_reveal: hasPhoneReveal }] };
    }

    if (
      normalized.startsWith('SELECT EXISTS') &&
      normalized.includes('FROM "reports"')
    ) {
      const buyerId = String(params[0]);
      const postId = String(params[1]);
      const exists = this.reports.some(
        (r) =>
          r.buyer_id === buyerId &&
          r.post_id === postId &&
          ReportStateMachine.isActiveStatus(r.status),
      );
      return { rows: [{ exists }] };
    }

    if (normalized.includes('FROM "system_configs"')) {
      const val = this.systemConfigs.get(String(params[0]));
      return { rows: val !== undefined ? [{ config_value: val }] : [] };
    }

    if (normalized.startsWith('INSERT INTO "reports"')) {
      const createdAt = new Date();
      const deadlineHours = Number(params[6]);
      const row: ReportRow = {
        id: randomUUID(),
        buyer_id: String(params[0]),
        seller_id: String(params[1]),
        post_id: String(params[2]),
        reason_code: params[3] as ReportReasonCode,
        description: String(params[4]),
        status: params[5] as ReportRow['status'],
        response_deadline_at: new Date(
          createdAt.getTime() + deadlineHours * 3600_000,
        ),
        seller_response: null,
        seller_evidence_keys: [],
        seller_responded_at: null,
        resolved_by: null,
        resolution_note: null,
        is_early_reviewed: false,
        reputation_event_id: null,
        created_at: createdAt,
        resolved_at: null,
      };
      this.reports.push(row);
      return { rows: [row] };
    }

    if (
      normalized.startsWith('SELECT "id" FROM "reports"') &&
      normalized.includes(`"status" = 'WAITING_SELLER_RESPONSE'`) &&
      normalized.includes('"response_deadline_at" <= clock_timestamp()')
    ) {
      const limit = Number(params[0]);
      const nowMs = Date.now();
      const ids = this.reports
        .filter(
          (r) =>
            r.status === 'WAITING_SELLER_RESPONSE' &&
            new Date(r.response_deadline_at).getTime() <= nowMs,
        )
        .sort(
          (a, b) =>
            new Date(a.response_deadline_at).getTime() -
            new Date(b.response_deadline_at).getTime(),
        )
        .slice(0, limit)
        .map((r) => ({ id: r.id }));
      return { rows: ids };
    }

    if (
      normalized.startsWith('SELECT COUNT(*)::int AS "total" FROM "reports"')
    ) {
      const userId = String(params[0]);
      const total = this.reports.filter(
        (r) => r.buyer_id === userId || r.seller_id === userId,
      ).length;
      return { rows: [{ total }] };
    }

    if (
      normalized.includes('FROM "reports"') &&
      normalized.includes('WHERE "buyer_id" = $1 OR "seller_id" = $1') &&
      normalized.includes('ORDER BY "created_at" DESC')
    ) {
      const userId = String(params[0]);
      const limit = Number(params[1]);
      const offset = Number(params[2]);
      const rows = this.reports
        .filter((r) => r.buyer_id === userId || r.seller_id === userId)
        .sort(
          (a, b) =>
            new Date(b.created_at).getTime() - new Date(a.created_at).getTime() ||
            b.id.localeCompare(a.id),
        )
        .slice(offset, offset + limit);
      return { rows };
    }

    if (
      normalized.includes('FROM "reports"') &&
      normalized.includes('WHERE "id" = $1')
    ) {
      const report = this.reports.find((r) => r.id === String(params[0]));
      return { rows: report ? [report] : [] };
    }

    if (normalized.startsWith('UPDATE "reports" SET "seller_response"')) {
      const response = String(params[0]);
      const evidenceKeys = Array.isArray(params[1])
        ? (params[1] as string[])
        : [];
      const reportId = String(params[2]);
      const nowMs = Date.now();
      const report = this.reports.find(
        (r) =>
          r.id === reportId &&
          r.status === 'WAITING_SELLER_RESPONSE' &&
          new Date(r.response_deadline_at).getTime() >= nowMs,
      );
      if (!report) return { rows: [] };
      report.seller_response = response;
      report.seller_evidence_keys = evidenceKeys;
      report.seller_responded_at = new Date();
      report.status = 'UNDER_REVIEW';
      return { rows: [report] };
    }

    if (normalized.startsWith(`UPDATE "reports" SET "status" = 'NO_RESPONSE'`)) {
      const reportId = String(params[0]);
      const nowMs = Date.now();
      const report = this.reports.find(
        (r) =>
          r.id === reportId &&
          r.status === 'WAITING_SELLER_RESPONSE' &&
          new Date(r.response_deadline_at).getTime() <= nowMs,
      );
      if (!report) return { rows: [] };
      report.status = 'NO_RESPONSE';
      return { rows: [report] };
    }

    if (normalized.startsWith('INSERT INTO "notifications"')) {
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

    if (normalized.startsWith('INSERT INTO "audit_logs"')) {
      if (normalized.includes(`VALUES ('SYSTEM', NULL`)) {
        this.auditLogs.push({
          id: randomUUID(),
          actor_type: 'SYSTEM',
          actor_id: null,
          action: String(params[0]),
          target_type: 'REPORT',
          target_id: String(params[1]),
          details: JSON.parse(String(params[2])) as Record<string, unknown>,
          created_at: new Date(),
        });
      } else {
        this.auditLogs.push({
          id: randomUUID(),
          actor_type: 'USER',
          actor_id: String(params[0]),
          action: String(params[1]),
          target_type: 'REPORT',
          target_id: String(params[2]),
          details: JSON.parse(String(params[3])) as Record<string, unknown>,
          created_at: new Date(),
        });
      }
      return { rows: [] };
    }

    return { rows: [] };
  }
}

describe('CMP-23 — Seller Report Response, Evidences & NO_RESPONSE Deadline Job (e2e)', () => {
  let app: INestApplication;
  let deadlineJob: ReportDeadlineJob;
  const fakeDb = new InMemoryPostgresForSellerResponse();

  const sellerAlice: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'alice.seller@ptithcm.edu.vn',
    display_name: 'Alice Seller',
    phone_number: '0901111111',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    no_response_count: 0,
    province: 'TP. Hồ Chí Minh',
    deleted_at: null,
  };

  const buyerBob: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'bob.buyer@ptithcm.edu.vn',
    display_name: 'Bob Buyer',
    phone_number: '0902222222',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    no_response_count: 0,
    province: 'Hà Nội',
    deleted_at: null,
  };

  const strangerUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'stranger@ptithcm.edu.vn',
    display_name: 'Stranger User',
    phone_number: '0903333333',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    no_response_count: 0,
    province: 'Đà Nẵng',
    deleted_at: null,
  };

  const pendingUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'pending@ptithcm.edu.vn',
    display_name: 'Pending User',
    phone_number: null,
    role: 'USER',
    verification_status: 'PENDING',
    reputation_score: 5.0,
    no_response_count: 0,
    province: 'Hà Nội',
    deleted_at: null,
  };

  const adminUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'admin@ptithcm.edu.vn',
    display_name: 'Admin Moderation',
    phone_number: null,
    role: 'ADMIN',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    no_response_count: 0,
    province: 'TP. Hồ Chí Minh',
    deleted_at: null,
  };

  const sellPostId1 = randomUUID();
  const sellPostId2 = randomUUID();
  const buyerBuyRequestId = randomUUID();

  let sellerToken: string;
  let buyerToken: string;
  let strangerToken: string;
  let pendingToken: string;
  let adminToken: string;

  let report1Id: string;
  let report2OverdueId: string;

  beforeAll(async () => {
    fakeDb.seedUser(sellerAlice);
    fakeDb.seedUser(buyerBob);
    fakeDb.seedUser(strangerUser);
    fakeDb.seedUser(pendingUser);
    fakeDb.seedUser(adminUser);

    fakeDb.seedPost(
      {
        id: sellPostId1,
        owner_id: sellerAlice.id,
        post_type: 'SELL',
        title: 'Bán giáo trình Mạng máy tính',
        description: 'Sách còn mới',
        category_id: 'TEXTBOOK',
        province: 'TP. Hồ Chí Minh',
        status: 'ACTIVE',
        created_at: new Date('2026-12-01T08:00:00Z'),
        updated_at: new Date('2026-12-01T08:00:00Z'),
        deleted_at: null,
      },
      { price: 80000, condition: 'Mới 95%', allowPhoneReveal: true },
    );

    fakeDb.seedPost(
      {
        id: sellPostId2,
        owner_id: sellerAlice.id,
        post_type: 'SELL',
        title: 'Bán bàn phím cơ cũ',
        description: 'Switch red êm',
        category_id: 'ELECTRONICS',
        province: 'TP. Hồ Chí Minh',
        status: 'ACTIVE',
        created_at: new Date('2026-12-01T09:00:00Z'),
        updated_at: new Date('2026-12-01T09:00:00Z'),
        deleted_at: null,
      },
      { price: 450000, condition: 'Tốt', allowPhoneReveal: true },
    );

    fakeDb.seedPost({
      id: buyerBuyRequestId,
      owner_id: buyerBob.id,
      post_type: 'BUY_REQUEST',
      title: 'Cần mua máy tính Casio',
      description: 'Tìm quanh quận 9',
      category_id: 'ELECTRONICS',
      province: 'TP. Hồ Chí Minh',
      status: 'ACTIVE',
      created_at: new Date('2026-12-01T10:00:00Z'),
      updated_at: new Date('2026-12-01T10:00:00Z'),
      deleted_at: null,
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        DatabaseModule,
        StorageModule,
        CategoriesModule,
        PostsModule,
        ChatModule,
        ReportsModule,
        JobsModule,
      ],
    })
      .overrideProvider(PostgresService)
      .useValue(fakeDb)
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());

    await app.init();

    deadlineJob = moduleFixture.get(ReportDeadlineJob);
    const accessJwt = moduleFixture.get<JwtService>(ACCESS_TOKEN_JWT);

    sellerToken = accessJwt.sign({
      sub: sellerAlice.id,
      email: sellerAlice.school_email,
      role: 'USER',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });
    buyerToken = accessJwt.sign({
      sub: buyerBob.id,
      email: buyerBob.school_email,
      role: 'USER',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });
    strangerToken = accessJwt.sign({
      sub: strangerUser.id,
      email: strangerUser.school_email,
      role: 'USER',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });
    pendingToken = accessJwt.sign({
      sub: pendingUser.id,
      email: pendingUser.school_email,
      role: 'USER',
      verificationStatus: 'PENDING',
      typ: 'access',
    });
    adminToken = accessJwt.sign({
      sub: adminUser.id,
      email: adminUser.school_email,
      role: 'ADMIN',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });

    // Buyer reveals phone on both SELL posts and submits two reports
    await request(app.getHttpServer())
      .post(`/api/v1/posts/${sellPostId1}/reveal-phone`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);
    const r1 = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        postId: sellPostId1,
        reasonCode: 'MISLEADING_INFO',
        description: 'Ảnh và mô tả khác tình trạng thực tế.',
      })
      .expect(201);
    report1Id = r1.body.data.id;

    await request(app.getHttpServer())
      .post(`/api/v1/posts/${sellPostId2}/reveal-phone`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .expect(200);
    const r2 = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({
        postId: sellPostId2,
        reasonCode: 'STALE_SOLD_POST',
        description: 'Người bán báo hết hàng nhưng tin vẫn ACTIVE.',
      })
      .expect(201);
    report2OverdueId = r2.body.data.id;
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('AC1: seller reads reports targeting them via GET /me/reports and GET /reports/:id without buyer PII', async () => {
    const listRes = await request(app.getHttpServer())
      .get('/api/v1/me/reports?page=1&limit=10')
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(200);

    expect(listRes.body.meta.total).toBe(2);
    expect(
      listRes.body.data.every(
        (r: { sellerId: string; status: string }) =>
          r.sellerId === sellerAlice.id && r.status === 'WAITING_SELLER_RESPONSE',
      ),
    ).toBe(true);

    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/reports/${report1Id}`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .expect(200);

    const detail = detailRes.body.data as Record<string, unknown>;
    expect(detail.id).toBe(report1Id);
    expect(detail.reasonCode).toBe('MISLEADING_INFO');
    expect(detail.description).toBe('Ảnh và mô tả khác tình trạng thực tế.');
    expect(typeof detail.responseDeadlineAt).toBe('string');
    expect(JSON.stringify(detail)).not.toContain(buyerBob.school_email);
    expect(JSON.stringify(detail)).not.toContain(buyerBob.phone_number!);
  });

  it('AC3: blocks non-seller, buyer, stranger, guest, PENDING, and ADMIN from accessing/responding', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/reports/${report1Id}`)
      .expect(401);

    await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${pendingToken}`)
      .send({ response: 'Pending trying' })
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/reports/${report1Id}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .send({ response: 'Stranger trying' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ response: 'Buyer trying to respond' })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ response: 'Admin trying' })
      .expect(403);
  });

  it('AC2: validates evidence rules (415/413/400) and accepts valid response + evidence files, moving to UNDER_REVIEW and notifying Admin', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .field('response', 'File zip không hợp lệ')
      .attach('evidences', Buffer.from('PK\x03\x04'), {
        filename: 'bad.zip',
        contentType: 'application/zip',
      })
      .expect(415);

    await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .field('response', 'File quá 5MB')
      .attach('evidences', Buffer.alloc(REPORT_EVIDENCE_MAX_BYTES + 1, 1), {
        filename: 'huge.jpg',
        contentType: 'image/jpeg',
      })
      .expect(413);

    const tooManyReq = request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .field('response', 'Quá 5 file');
    for (let i = 0; i < 6; i += 1) {
      tooManyReq.attach('evidences', Buffer.from([1, 2, 3]), {
        filename: `img-${i}.jpg`,
        contentType: 'image/jpeg',
      });
    }
    await tooManyReq.expect(400);

    // MIME spoofing: declared image/png but the buffer is HTML/script text -> 415
    const spoofRes = await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .field('response', 'Tệp giả mạo định dạng')
      .attach('evidences', Buffer.from('<script>alert(1)</script>'), {
        filename: 'evil.png',
        contentType: 'image/png',
      })
      .expect(415);
    expect(spoofRes.body.error.code).toBe('UNSUPPORTED_MEDIA_TYPE');

    // 0-byte file is a client validation error (400), not 413
    const emptyRes = await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .field('response', 'Tệp rỗng')
      .attach('evidences', Buffer.alloc(0), {
        filename: 'empty.pdf',
        contentType: 'application/pdf',
      })
      .expect(400);
    expect(emptyRes.body.error.code).toBe('VALIDATION_FAILED');

    // Valid multipart submission with 2 evidence files (JPEG + PDF)
    const okRes = await request(app.getHttpServer())
      .post(`/api/v1/reports/${report1Id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .field('response', 'Tôi đính kèm ảnh chụp thực tế sách và hóa đơn mua.')
      .attach('evidences', Buffer.from([0xff, 0xd8, 0xff]), {
        filename: 'book-photo.jpg',
        contentType: 'image/jpeg',
      })
      .attach('evidences', Buffer.from('%PDF-1.7'), {
        filename: 'invoice.pdf',
        contentType: 'application/pdf',
      })
      .expect(200);

    const updatedDto = okRes.body.data as Record<string, unknown>;
    expect(updatedDto.status).toBe('UNDER_REVIEW');
    expect(updatedDto.sellerResponse).toBe(
      'Tôi đính kèm ảnh chụp thực tế sách và hóa đơn mua.',
    );
    expect('sellerEvidenceKeys' in updatedDto).toBe(false);
    expect('resolvedAt' in updatedDto).toBe(false);

    const stored = fakeDb.reports.find((r) => r.id === report1Id)!;
    expect(stored.seller_evidence_keys).toHaveLength(2);
    expect(
      stored.seller_evidence_keys!.every((k) =>
        k.startsWith(`report-evidences/${report1Id}/`),
      ),
    ).toBe(true);

    expect(
      fakeDb.notifications.some(
        (n) =>
          n.recipient_id === adminUser.id &&
          n.type === 'REPORT_SELLER_RESPONDED' &&
          n.reference_id === report1Id,
      ),
    ).toBe(true);
  });

  it('AC4: overdue report rejects late submission (422), ReportDeadlineJob moves it to NO_RESPONSE without auto-blaming, then blocks later submission (409)', async () => {
    const overdueReport = fakeDb.reports.find((r) => r.id === report2OverdueId)!;
    overdueReport.response_deadline_at = new Date(Date.now() - 120_000);

    // Real-time guard rejects late response before job runs
    const lateRes = await request(app.getHttpServer())
      .post(`/api/v1/reports/${report2OverdueId}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ response: 'Trễ hạn' })
      .expect(422);
    expect(lateRes.body.error.code).toBe('SELLER_RESPONSE_DEADLINE_EXCEEDED');

    // Run deadline job
    const summary = await deadlineJob.runDeadlineCheckCycle();
    expect(summary).toEqual({
      skippedDueToLock: false,
      reportsMarkedNoResponse: 1,
    });

    expect(overdueReport.status).toBe('NO_RESPONSE');
    expect(overdueReport.resolved_at).toBeNull();
    expect(overdueReport.resolved_by).toBeNull();
    expect(overdueReport.resolution_note).toBeNull();

    // Does NOT auto-hide post or suspend seller
    expect(fakeDb.posts.get(sellPostId2)?.status).toBe('ACTIVE');
    expect(fakeDb.users.get(sellerAlice.id)?.verification_status).toBe(
      'APPROVED',
    );
    expect(fakeDb.users.get(sellerAlice.id)?.no_response_count).toBe(1);

    // System audit log & notifications for Admin and Seller
    expect(
      fakeDb.auditLogs.some(
        (l) =>
          l.actor_type === 'SYSTEM' &&
          l.action === 'REPORT_NO_RESPONSE_TIMEOUT' &&
          l.target_id === report2OverdueId,
      ),
    ).toBe(true);
    expect(
      fakeDb.notifications.some(
        (n) =>
          n.recipient_id === adminUser.id &&
          n.type === 'REPORT_NO_RESPONSE' &&
          n.reference_id === report2OverdueId,
      ),
    ).toBe(true);
    expect(
      fakeDb.notifications.some(
        (n) =>
          n.recipient_id === sellerAlice.id &&
          n.type === 'REPORT_NO_RESPONSE' &&
          n.reference_id === report2OverdueId,
      ),
    ).toBe(true);

    // Subsequent seller response after NO_RESPONSE -> 409 INVALID_REPORT_STATUS
    const afterJobRes = await request(app.getHttpServer())
      .post(`/api/v1/reports/${report2OverdueId}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ response: 'Nộp sau khi đã NO_RESPONSE' })
      .expect(409);
    expect(afterJobRes.body.error.code).toBe('INVALID_REPORT_STATUS');
  });

  it('AC5: seller cannot counter-report buyer via POST /reports', async () => {
    const selfRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        postId: sellPostId1,
        reasonCode: 'OTHER',
        description: 'Seller cố gửi báo cáo ngược.',
      })
      .expect(422);
    expect(selfRes.body.error.code).toBe('SELF_REPORT_NOT_ALLOWED');

    const buyReqRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        postId: buyerBuyRequestId,
        reasonCode: 'OTHER',
        description: 'Seller cố báo cáo tin BUY_REQUEST của buyer.',
      })
      .expect(422);
    expect(buyReqRes.body.error.code).toBe('INVALID_POST_TYPE');

    const spoofRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        postId: sellPostId1,
        reasonCode: 'OTHER',
        description: 'Thử chèn targetUserId',
        targetUserId: buyerBob.id,
      })
      .expect(400);
    expect(spoofRes.body.error.code).toBe('VALIDATION_FAILED');
  });
});
