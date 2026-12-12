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
import { ReportStateMachine } from '../src/modules/reports/state/report-state-machine';

interface FakeUserRecord {
  id: string;
  school_email: string;
  display_name: string;
  phone_number: string | null;
  role: UserRole;
  verification_status: VerificationStatus;
  reputation_score: number;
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

class InMemoryPostgresForReports {
  public users = new Map<string, FakeUserRecord>();
  public posts = new Map<string, FakePostRecord>();
  public sellDetails = new Map<
    string,
    { post_id: string; price: string; condition: string; allow_phone_reveal: boolean }
  >();
  public conversations: Array<{
    id: string;
    post_id: string;
    member_low_id: string;
    member_high_id: string;
    status: 'OPEN' | 'ARCHIVED';
    last_message_at: Date | null;
    created_at: Date;
  }> = [];
  public messages: Array<{
    id: string;
    conversation_id: string;
    sender_id: string;
    type: 'TEXT' | 'ATTACHMENT';
    content: string | null;
    created_at: Date;
    expires_at: Date;
  }> = [];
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
    actor_id: string;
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

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    const normalized = sql.replace(/\s+/g, ' ').trim();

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

    if (
      normalized.includes('FROM "users" u') &&
      normalized.includes('WHERE u."id" = ANY($1::uuid[])')
    ) {
      const ids = params[0] as string[];
      const matched = ids
        .map((id) => this.users.get(id))
        .filter((u): u is FakeUserRecord => !!u && u.deleted_at === null)
        .map((u) => ({
          id: u.id,
          display_name: u.display_name,
          verification_status: u.verification_status,
          reputation_score: u.reputation_score,
          province: u.province,
        }));
      return { rows: matched };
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
      normalized.includes('p."owner_id" AS "seller_id"')
    ) {
      const post = this.posts.get(String(params[0]));
      if (!post || post.deleted_at !== null) return { rows: [] };
      const seller = this.users.get(post.owner_id);
      if (!seller || seller.deleted_at !== null) return { rows: [] };
      return {
        rows: [
          {
            id: post.id,
            seller_id: post.owner_id,
            post_type: post.post_type,
            status: post.status,
            seller_verification_status: seller.verification_status,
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

    if (normalized.startsWith('INSERT INTO "conversations"')) {
      const postId = String(params[0]);
      const lowId = String(params[1]);
      const highId = String(params[2]);
      const existing = this.conversations.find(
        (c) =>
          c.post_id === postId &&
          c.member_low_id === lowId &&
          c.member_high_id === highId,
      );
      if (existing) return { rows: [existing] };

      const conv = {
        id: randomUUID(),
        post_id: postId,
        member_low_id: lowId,
        member_high_id: highId,
        status: 'OPEN' as const,
        last_message_at: null,
        created_at: new Date(),
      };
      this.conversations.push(conv);
      return { rows: [conv] };
    }

    if (normalized.startsWith('UPDATE "conversations" SET "last_message_at"')) {
      const conv = this.conversations.find((c) => c.id === String(params[0]));
      if (conv) {
        conv.last_message_at = new Date();
      }
      return { rows: [] };
    }

    if (
      normalized.includes('FROM "conversations" c') &&
      normalized.includes('JOIN "posts" p') &&
      normalized.includes('WHERE c.id = $1')
    ) {
      const conv = this.conversations.find((c) => c.id === String(params[0]));
      if (!conv) return { rows: [] };
      const post = this.posts.get(conv.post_id);
      const uLow = this.users.get(conv.member_low_id);
      const uHigh = this.users.get(conv.member_high_id);
      return {
        rows: [
          {
            id: conv.id,
            post_id: conv.post_id,
            member_low_id: conv.member_low_id,
            member_high_id: conv.member_high_id,
            status: conv.status,
            post_owner_id: post?.owner_id ?? 'unknown',
            post_status: post?.status ?? 'ACTIVE',
            post_type: post?.post_type ?? 'SELL',
            member_low_status: uLow?.verification_status ?? 'APPROVED',
            member_high_status: uHigh?.verification_status ?? 'APPROVED',
          },
        ],
      };
    }

    if (normalized.startsWith('INSERT INTO "messages"')) {
      const msg = {
        id: randomUUID(),
        conversation_id: String(params[0]),
        sender_id: String(params[1]),
        type: 'TEXT' as const,
        content: String(params[2]),
        created_at: new Date(),
        expires_at: new Date(Date.now() + 90 * 86400_000),
      };
      this.messages.push(msg);
      return { rows: [msg] };
    }

    if (normalized.includes('AS "has_valid_chat"')) {
      const postId = String(params[0]);
      const lowId = String(params[1]);
      const highId = String(params[2]);
      const buyerId = String(params[3]);
      const sellerId = String(params[4]);

      const conv = this.conversations.find(
        (c) =>
          c.post_id === postId &&
          c.member_low_id === lowId &&
          c.member_high_id === highId,
      );
      const hasValidChat =
        conv !== undefined &&
        (conv.last_message_at !== null ||
          this.messages.some((m) => m.conversation_id === conv.id));

      const hasPhoneReveal = this.phoneRevealEvents.some(
        (e) =>
          e.viewer_id === buyerId &&
          e.post_id === postId &&
          e.seller_id === sellerId,
      );

      return {
        rows: [
          {
            has_valid_chat: hasValidChat,
            has_phone_reveal: hasPhoneReveal,
          },
        ],
      };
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
      const buyerId = String(params[0]);
      const sellerId = String(params[1]);
      const postId = String(params[2]);

      const duplicate = this.reports.some(
        (r) =>
          r.buyer_id === buyerId &&
          r.post_id === postId &&
          ReportStateMachine.isActiveStatus(r.status),
      );
      if (duplicate) {
        const pgErr = new Error('duplicate key value violates unique constraint') as Error & {
          code: string;
          constraint: string;
        };
        pgErr.code = '23505';
        pgErr.constraint = 'uq_active_report_per_buyer';
        throw pgErr;
      }

      const createdAt = new Date();
      const deadlineHours = Number(params[6]);
      const row: ReportRow = {
        id: randomUUID(),
        buyer_id: buyerId,
        seller_id: sellerId,
        post_id: postId,
        reason_code: params[3] as ReportReasonCode,
        description: String(params[4]),
        status: params[5] as ReportRow['status'],
        response_deadline_at: new Date(
          createdAt.getTime() + deadlineHours * 3600_000,
        ),
        seller_response: null,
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
      return { rows: [] };
    }

    return { rows: [] };
  }
}

describe('CMP-19 — Violation Reporting & User Report Lifecycle (e2e)', () => {
  let app: INestApplication;
  const fakeDb = new InMemoryPostgresForReports();

  const sellerAlice: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'alice@ptithcm.edu.vn',
    display_name: 'Alice Người Bán',
    phone_number: '0901234567',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    province: 'TP. Hồ Chí Minh',
    deleted_at: null,
  };

  const buyerChat: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'buyer.chat@ptithcm.edu.vn',
    display_name: 'Buyer Chat',
    phone_number: '0902222222',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    province: 'TP. Hồ Chí Minh',
    deleted_at: null,
  };

  const buyerPhone: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'buyer.phone@ptithcm.edu.vn',
    display_name: 'Buyer Phone',
    phone_number: '0903333333',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    province: 'Hà Nội',
    deleted_at: null,
  };

  const strangerApproved: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'stranger@ptithcm.edu.vn',
    display_name: 'Stranger Approved',
    phone_number: '0904444444',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    province: 'Đà Nẵng',
    deleted_at: null,
  };

  const pendingUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'pending@ptithcm.edu.vn',
    display_name: 'Pending Student',
    phone_number: null,
    role: 'USER',
    verification_status: 'PENDING',
    reputation_score: 5.0,
    province: 'TP. Hồ Chí Minh',
    deleted_at: null,
  };

  const rejectedUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'rejected@ptithcm.edu.vn',
    display_name: 'Rejected Student',
    phone_number: null,
    role: 'USER',
    verification_status: 'REJECTED',
    reputation_score: 5.0,
    province: 'Hà Nội',
    deleted_at: null,
  };

  const suspendedUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'suspended@ptithcm.edu.vn',
    display_name: 'Suspended User',
    phone_number: null,
    role: 'USER',
    verification_status: 'SUSPENDED',
    reputation_score: 1.0,
    province: 'Hà Nội',
    deleted_at: null,
  };

  const adminUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'admin@ptithcm.edu.vn',
    display_name: 'Admin PTIT',
    phone_number: null,
    role: 'ADMIN',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    province: 'TP. Hồ Chí Minh',
    deleted_at: null,
  };

  const sellPostId = randomUUID();
  const buyRequestPostId = randomUUID();
  const hiddenSellPostId = randomUUID();

  let sellerToken: string;
  let buyerChatToken: string;
  let buyerPhoneToken: string;
  let strangerToken: string;
  let pendingToken: string;
  let rejectedToken: string;
  let suspendedStaleApprovedToken: string;
  let adminToken: string;

  beforeAll(async () => {
    fakeDb.seedUser(sellerAlice);
    fakeDb.seedUser(buyerChat);
    fakeDb.seedUser(buyerPhone);
    fakeDb.seedUser(strangerApproved);
    fakeDb.seedUser(pendingUser);
    fakeDb.seedUser(rejectedUser);
    fakeDb.seedUser(suspendedUser);
    fakeDb.seedUser(adminUser);

    fakeDb.seedPost(
      {
        id: sellPostId,
        owner_id: sellerAlice.id,
        post_type: 'SELL',
        title: 'Bán laptop Dell Latitude cũ',
        description: 'Máy còn đẹp',
        category_id: 'ELECTRONICS',
        province: 'TP. Hồ Chí Minh',
        status: 'ACTIVE',
        created_at: new Date('2026-12-01T08:00:00Z'),
        updated_at: new Date('2026-12-01T08:00:00Z'),
        deleted_at: null,
      },
      { price: 5500000, condition: 'Tốt', allowPhoneReveal: true },
    );

    fakeDb.seedPost({
      id: buyRequestPostId,
      owner_id: sellerAlice.id,
      post_type: 'BUY_REQUEST',
      title: 'Cần mua giáo trình Mạng máy tính',
      description: 'Cần gấp',
      category_id: 'TEXTBOOK',
      province: 'TP. Hồ Chí Minh',
      status: 'ACTIVE',
      created_at: new Date('2026-12-01T09:00:00Z'),
      updated_at: new Date('2026-12-01T09:00:00Z'),
      deleted_at: null,
    });

    fakeDb.seedPost(
      {
        id: hiddenSellPostId,
        owner_id: sellerAlice.id,
        post_type: 'SELL',
        title: 'Bài đã ẩn',
        description: 'Hidden',
        category_id: 'ELECTRONICS',
        province: 'TP. Hồ Chí Minh',
        status: 'HIDDEN',
        created_at: new Date('2026-12-01T10:00:00Z'),
        updated_at: new Date('2026-12-01T10:00:00Z'),
        deleted_at: null,
      },
      { price: 100000, condition: 'Cũ', allowPhoneReveal: true },
    );

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        DatabaseModule,
        StorageModule,
        CategoriesModule,
        PostsModule,
        ChatModule,
        ReportsModule,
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

    const accessJwt = moduleFixture.get<JwtService>(ACCESS_TOKEN_JWT);
    sellerToken = accessJwt.sign({
      sub: sellerAlice.id,
      email: sellerAlice.school_email,
      role: 'USER',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });
    buyerChatToken = accessJwt.sign({
      sub: buyerChat.id,
      email: buyerChat.school_email,
      role: 'USER',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });
    buyerPhoneToken = accessJwt.sign({
      sub: buyerPhone.id,
      email: buyerPhone.school_email,
      role: 'USER',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });
    strangerToken = accessJwt.sign({
      sub: strangerApproved.id,
      email: strangerApproved.school_email,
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
    rejectedToken = accessJwt.sign({
      sub: rejectedUser.id,
      email: rejectedUser.school_email,
      role: 'USER',
      verificationStatus: 'REJECTED',
      typ: 'access',
    });
    suspendedStaleApprovedToken = accessJwt.sign({
      sub: suspendedUser.id,
      email: suspendedUser.school_email,
      role: 'USER',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });
    adminToken = accessJwt.sign({
      sub: adminUser.id,
      email: adminUser.school_email,
      role: 'ADMIN',
      verificationStatus: 'APPROVED',
      typ: 'access',
    });
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('AC5: blocks report submission before any interaction or when conversation has 0 messages (422 INTERACTION_REQUIRED)', async () => {
    const beforeConvRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'MISLEADING_INFO',
        description: 'Chưa hề tương tác nhưng cố gửi báo cáo.',
      })
      .expect(422);
    expect(beforeConvRes.body.error.code).toBe('INTERACTION_REQUIRED');

    const convRes = await request(app.getHttpServer())
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({ postId: sellPostId })
      .expect(201);

    const emptyConvRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'MISLEADING_INFO',
        description: 'Chỉ mở phòng chat chưa nhắn tin.',
      })
      .expect(422);
    expect(emptyConvRes.body.error.code).toBe('INTERACTION_REQUIRED');

    const hiddenRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({
        postId: hiddenSellPostId,
        reasonCode: 'OTHER',
        description: 'Bài ẩn chưa tương tác.',
      })
      .expect(404);
    expect(hiddenRes.body.error.code).toBe('POST_NOT_FOUND');

    expect(convRes.body.data.id).toBeDefined();
  });

  it('AC1-AC4 (Chat): sending a chat message unlocks report submission, stores notification/audit log, and retrieves history', async () => {
    const convId = fakeDb.conversations[0].id;
    await request(app.getHttpServer())
      .post(`/api/v1/conversations/${convId}/messages`)
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({ content: 'Máy còn không bạn ơi?' })
      .expect(201);

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'MISLEADING_INFO',
        description: 'Người bán báo cấu hình khác với bài đăng.',
      })
      .expect(201);

    expect(createRes.body.success).toBe(true);
    expect(typeof createRes.body.timestamp).toBe('string');
    const report = createRes.body.data as Record<string, unknown>;
    expect(Object.keys(report).sort()).toEqual([
      'buyerId',
      'createdAt',
      'description',
      'id',
      'postId',
      'reasonCode',
      'responseDeadlineAt',
      'sellerId',
      'status',
    ]);
    expect(report.buyerId).toBe(buyerChat.id);
    expect(report.sellerId).toBe(sellerAlice.id);
    expect(report.postId).toBe(sellPostId);
    expect(report.status).toBe('WAITING_SELLER_RESPONSE');
    const diffHours =
      (new Date(String(report.responseDeadlineAt)).getTime() -
        new Date(String(report.createdAt)).getTime()) /
      3600_000;
    expect(diffHours).toBeGreaterThan(47.9);
    expect(diffHours).toBeLessThan(48.1);

    expect(fakeDb.notifications).toHaveLength(1);
    expect(fakeDb.notifications[0]).toMatchObject({
      recipient_id: sellerAlice.id,
      type: 'REPORT_CREATED',
      reference_id: report.id,
    });
    expect(fakeDb.auditLogs[0]).toMatchObject({
      actor_id: buyerChat.id,
      action: 'REPORT_CREATED',
      target_id: report.id,
      details: expect.objectContaining({
        interactionEvidence: 'CHAT',
        deadlineHours: 48,
      }),
    });

    const myReportsRes = await request(app.getHttpServer())
      .get('/api/v1/me/reports?page=1&limit=10')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .expect(200);
    expect(myReportsRes.body.meta).toEqual({
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
    });
    expect(myReportsRes.body.data[0].id).toBe(report.id);

    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/reports/${report.id}`)
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .expect(200);
    expect(detailRes.body.data.id).toBe(report.id);
  });

  it('AC1-AC4 (Phone reveal) + custom system_configs deadline + duplicate protection (409)', async () => {
    fakeDb.systemConfigs.set('report_response_deadline_hours', '24');

    await request(app.getHttpServer())
      .post(`/api/v1/posts/${sellPostId}/reveal-phone`)
      .set('Authorization', `Bearer ${buyerPhoneToken}`)
      .expect(200);

    const createRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerPhoneToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'STALE_SOLD_POST',
        description: 'Gọi điện người bán báo đã bán từ tuần trước nhưng vẫn để tin.',
      })
      .expect(201);

    const report = createRes.body.data;
    const diffHours =
      (new Date(report.responseDeadlineAt).getTime() -
        new Date(report.createdAt).getTime()) /
      3600_000;
    expect(diffHours).toBeGreaterThan(23.9);
    expect(diffHours).toBeLessThan(24.1);

    const dupRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerPhoneToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'OTHER',
        description: 'Thử gửi báo cáo trùng lần 2.',
      })
      .expect(409);
    expect(dupRes.body.error.code).toBe('DUPLICATE_ACTIVE_REPORT');

    fakeDb.systemConfigs.delete('report_response_deadline_hours');
  });

  it('validates DTO strictness (400), self-report (422), and BUY_REQUEST post type (422)', async () => {
    const badExtraField = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'OTHER',
        description: 'Test extra field',
        buyerId: sellerAlice.id,
      })
      .expect(400);
    expect(badExtraField.body.error.code).toBe('VALIDATION_FAILED');

    const badReason = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'UNKNOWN_REASON',
        description: 'Lý do không hợp lệ',
      })
      .expect(400);
    expect(badReason.body.error.code).toBe('VALIDATION_FAILED');

    const selfReport = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'OTHER',
        description: 'Tự báo cáo bài của chính mình.',
      })
      .expect(422);
    expect(selfReport.body.error.code).toBe('SELF_REPORT_NOT_ALLOWED');

    const buyPostReport = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({
        postId: buyRequestPostId,
        reasonCode: 'OTHER',
        description: 'Báo cáo bài BUY_REQUEST.',
      })
      .expect(422);
    expect(buyPostReport.body.error.code).toBe('INVALID_POST_TYPE');
  });

  it('enforces 3-tier access control and seller-response lifecycle', async () => {
    const targetReport = fakeDb.reports[0];

    await request(app.getHttpServer())
      .post('/api/v1/reports')
      .send({
        postId: sellPostId,
        reasonCode: 'OTHER',
        description: 'Guest report',
      })
      .expect(401);

    for (const token of [pendingToken, rejectedToken]) {
      const res = await request(app.getHttpServer())
        .post('/api/v1/reports')
        .set('Authorization', `Bearer ${token}`)
        .send({
          postId: sellPostId,
          reasonCode: 'OTHER',
          description: 'Unverified student report',
        })
        .expect(403);
      expect(res.body.error.code).toBe('ACCOUNT_NOT_VERIFIED');
    }

    const suspendedRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${suspendedStaleApprovedToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'OTHER',
        description: 'Suspended report',
      })
      .expect(403);
    expect(suspendedRes.body.error.code).toBe('ACCOUNT_SUSPENDED');

    await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'OTHER',
        description: 'Admin report',
      })
      .expect(403);

    await request(app.getHttpServer())
      .get(`/api/v1/reports/${targetReport.id}`)
      .set('Authorization', `Bearer ${strangerToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/v1/reports/${targetReport.id}/seller-response`)
      .set('Authorization', `Bearer ${buyerChatToken}`)
      .send({ response: 'Buyer trying to respond' })
      .expect(403);

    const respondRes = await request(app.getHttpServer())
      .post(`/api/v1/reports/${targetReport.id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ response: 'Tôi đã cập nhật đầy đủ cấu hình máy trong bài đăng.' })
      .expect(200);
    expect(respondRes.body.data.status).toBe('UNDER_REVIEW');
    expect(respondRes.body.data.sellerResponse).toBe(
      'Tôi đã cập nhật đầy đủ cấu hình máy trong bài đăng.',
    );
    expect(
      fakeDb.notifications.some(
        (n) =>
          n.recipient_id === adminUser.id &&
          n.type === 'REPORT_SELLER_RESPONDED' &&
          n.reference_id === targetReport.id,
      ),
    ).toBe(true);

    const secondRespondRes = await request(app.getHttpServer())
      .post(`/api/v1/reports/${targetReport.id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ response: 'Gửi lần 2' })
      .expect(409);
    expect(secondRespondRes.body.error.code).toBe('INVALID_REPORT_STATUS');

    const expiredReport = fakeDb.reports[1];
    expiredReport.response_deadline_at = new Date(Date.now() - 60_000);
    const expiredRes = await request(app.getHttpServer())
      .post(`/api/v1/reports/${expiredReport.id}/seller-response`)
      .set('Authorization', `Bearer ${sellerToken}`)
      .send({ response: 'Trễ hạn' })
      .expect(422);
    expect(expiredRes.body.error.code).toBe('SELLER_RESPONSE_DEADLINE_EXCEEDED');
  });

  it('AC6: allows re-reporting once the previous report is closed (DISMISSED / RESOLVED / NO_RESPONSE)', async () => {
    let previous = fakeDb.reports.find(
      (r) => r.buyer_id === buyerPhone.id && r.post_id === sellPostId,
    );
    expect(previous).toBeDefined();

    for (const closedStatus of ['DISMISSED', 'RESOLVED', 'NO_RESPONSE'] as const) {
      // Only active statuses are blocked by the partial unique index and the
      // service pre-check; a closed report must not block a brand new one.
      previous!.status = closedStatus;
      previous!.resolved_at = closedStatus === 'RESOLVED' ? new Date() : null;

      const createRes = await request(app.getHttpServer())
        .post('/api/v1/reports')
        .set('Authorization', `Bearer ${buyerPhoneToken}`)
        .send({
          postId: sellPostId,
          reasonCode: 'STALE_SOLD_POST',
          description: `Báo cáo lại sau khi báo cáo cũ đã ${closedStatus}.`,
        })
        .expect(201);

      expect(createRes.body.data.status).toBe('WAITING_SELLER_RESPONSE');
      expect(createRes.body.data.buyerId).toBe(buyerPhone.id);
      expect(createRes.body.data.postId).toBe(sellPostId);

      previous = fakeDb.reports.find(
        (r) => r.id === (createRes.body.data.id as string),
      );
      expect(previous).toBeDefined();
    }
  });

  it('AC6: accepts reports on SOLD / HIDDEN SELL posts when the buyer had prior interaction', async () => {
    // Close the currently active report so the duplicate guard does not fire.
    const active = fakeDb.reports.find(
      (r) =>
        r.buyer_id === buyerPhone.id &&
        r.post_id === sellPostId &&
        ReportStateMachine.isActiveStatus(r.status),
    );
    expect(active).toBeDefined();
    active!.status = 'DISMISSED';
    active!.resolved_at = null;

    // The seller marks the post as sold after the deal: the buyer already
    // revealed the phone number, so the report must still be accepted.
    fakeDb.posts.get(sellPostId)!.status = 'SOLD';

    const soldRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerPhoneToken}`)
      .send({
        postId: sellPostId,
        reasonCode: 'STALE_SOLD_POST',
        description: 'Người bán đã đánh dấu bán sau khi tôi chuyển khoản.',
      })
      .expect(201);
    expect(soldRes.body.data.status).toBe('WAITING_SELLER_RESPONSE');
    expect(soldRes.body.data.postId).toBe(sellPostId);

    // A HIDDEN post is only a 404 when the buyer never interacted; here the
    // buyer already revealed the seller phone number on this very post.
    fakeDb.phoneRevealEvents.push({
      id: randomUUID(),
      viewer_id: buyerPhone.id,
      post_id: hiddenSellPostId,
      seller_id: sellerAlice.id,
      revealed_at: new Date(),
    });

    const hiddenRes = await request(app.getHttpServer())
      .post('/api/v1/reports')
      .set('Authorization', `Bearer ${buyerPhoneToken}`)
      .send({
        postId: hiddenSellPostId,
        reasonCode: 'OTHER',
        description: 'Bài bị ẩn sau khi tôi đã xem số điện thoại người bán.',
      })
      .expect(201);
    expect(hiddenRes.body.data.status).toBe('WAITING_SELLER_RESPONSE');
    expect(hiddenRes.body.data.postId).toBe(hiddenSellPostId);

    fakeDb.posts.get(sellPostId)!.status = 'ACTIVE';
  });
});
