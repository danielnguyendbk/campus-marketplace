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
import { CleanupRetentionJob } from '../src/jobs/cleanup-retention.job';
import { JobsModule } from '../src/jobs/jobs.module';
import { ACCESS_TOKEN_JWT, UserRole, VerificationStatus } from '../src/modules/auth/auth.types';
import { CategoriesModule } from '../src/modules/categories/categories.module';
import { ChatModule } from '../src/modules/chat/chat.module';
import { ChatAttachmentStorageService } from '../src/modules/chat/services/chat-attachment-storage.service';
import { PostsModule } from '../src/modules/posts/posts.module';

interface FakeUserRecord {
  id: string;
  school_email: string;
  display_name: string;
  role: UserRole;
  verification_status: VerificationStatus;
  reputation_score: number;
  province: string | null;
}

interface FakePostRecord {
  id: string;
  owner_id: string;
  post_type: 'SELL' | 'BUY_REQUEST';
  title: string;
  description: string;
  category_id: string;
  province: string;
  status: 'ACTIVE' | 'HIDDEN' | 'SOLD' | 'CLOSED';
  close_reason: string | null;
  ended_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

interface FakeConversationRecord {
  id: string;
  post_id: string;
  member_low_id: string;
  member_high_id: string;
  status: 'OPEN' | 'ARCHIVED';
  last_message_at: Date | null;
  created_at: Date;
}

interface FakeMessageRecord {
  id: string;
  conversation_id: string;
  sender_id: string;
  type: 'TEXT' | 'ATTACHMENT';
  content: string | null;
  created_at: Date;
  expires_at: Date;
}

interface FakeAttachmentRecord {
  id: string;
  message_id: string;
  storage_key: string;
  mime_type: string;
  size_bytes: number;
  expires_at: Date;
  status: 'ACTIVE' | 'EXPIRED' | 'DELETED';
}

interface FakeProtectedImageRecord {
  id: string;
  storage_key: string;
  created_at: Date;
  post_id?: string;
  sort_order?: number;
}

/**
 * Minimal in-memory Postgres double for the retention E2E suite.
 * It never connects to Supabase, never drops a schema and never touches real files.
 */
class InMemoryPostgresForRetention {
  public users = new Map<string, FakeUserRecord>();
  public posts = new Map<string, FakePostRecord>();
  public conversations: FakeConversationRecord[] = [];
  public messages: FakeMessageRecord[] = [];
  public attachments: FakeAttachmentRecord[] = [];
  public systemConfigs = new Map<string, string>();
  public postImages: FakeProtectedImageRecord[] = [];
  public studentEvidences: FakeProtectedImageRecord[] = [];
  public otpVerifications: { id: string; expires_at: Date }[] = [];
  public protectedTablesQueried = false;

  seedUser(user: FakeUserRecord) {
    this.users.set(user.id, user);
  }

  seedPost(post: FakePostRecord) {
    this.posts.set(post.id, post);
  }

  async withTransaction<T>(callback: (client: unknown) => Promise<T>): Promise<T> {
    return callback(this);
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    const normalized = sql.replace(/\s+/g, ' ').trim();

    // Reading post images for the owner's post detail is a legitimate lifecycle
    // query; the canary below only trips when a cleanup query touches the
    // protected media tables (AC5).
    const isPostLifecycleImageRead = normalized.startsWith(
      'SELECT "id", "post_id", "storage_key", "sort_order" FROM "post_images"',
    );

    if (
      !isPostLifecycleImageRead &&
      (normalized.includes('"post_images"') || normalized.includes('"student_evidences"'))
    ) {
      // Retention must never query protected media tables (AC5).
      this.protectedTablesQueried = true;
    }

    if (normalized.includes('pg_try_advisory_lock')) {
      return { rows: [{ acquired: true }] };
    }

    if (normalized.includes('pg_advisory_unlock')) {
      return { rows: [] };
    }

    if (normalized.includes('FROM "system_configs"')) {
      const value = this.systemConfigs.get(String(params[0]));
      return { rows: value === undefined ? [] : [{ config_value: value }] };
    }

    if (normalized.includes('FROM "users"') && normalized.includes('WHERE "id" = $1')) {
      const user = this.users.get(String(params[0]));
      return { rows: user ? [user] : [] };
    }

    if (
      normalized.includes('FROM "posts" p') &&
      normalized.includes('p."owner_id" AS "seller_id"')
    ) {
      const post = this.posts.get(String(params[0]));
      if (!post) return { rows: [] };
      const seller = this.users.get(post.owner_id);
      if (!seller) return { rows: [] };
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

    // PostLifecycleService.findPostDetailById (posts + owner + optional details).
    if (
      normalized.includes('FROM "posts" p') &&
      normalized.includes('u."display_name" AS "owner_display_name"')
    ) {
      const post = this.posts.get(String(params[0]));
      if (!post) return { rows: [] };
      const owner = this.users.get(post.owner_id);
      if (!owner) return { rows: [] };
      return {
        rows: [
          {
            id: post.id,
            owner_id: post.owner_id,
            post_type: post.post_type,
            title: post.title,
            description: post.description,
            category_id: post.category_id,
            province: post.province,
            status: post.status,
            close_reason: post.close_reason,
            ended_at: post.ended_at,
            created_at: post.created_at,
            updated_at: post.updated_at,
            owner_display_name: owner.display_name,
            owner_verification_status: owner.verification_status,
            owner_reputation_score: owner.reputation_score,
            owner_province: owner.province,
            price: null,
            condition: null,
            allow_phone_reveal: null,
            budget_min: null,
            budget_max: null,
          },
        ],
      };
    }

    // PostLifecycleService.findPostDetailById image listing.
    if (isPostLifecycleImageRead) {
      const postId = String(params[0]);
      const rows = this.postImages
        .filter((img) => img.post_id === postId)
        .slice()
        .sort(
          (a, b) =>
            Number(a.sort_order ?? 0) - Number(b.sort_order ?? 0) ||
            a.id.localeCompare(b.id),
        )
        .map((img) => ({
          id: img.id,
          post_id: img.post_id,
          storage_key: img.storage_key,
          sort_order: Number(img.sort_order ?? 0),
        }));
      return { rows };
    }

    // PostLifecycleService.updatePostStatus (hide / activate / sold / close).
    if (normalized.startsWith('UPDATE "posts" p')) {
      const setClause = normalized.split(' WHERE ')[0] ?? '';
      if (/\bSET\b.*\bp\."/i.test(setClause)) {
        throw new Error(
          'PostgreSQL syntax error (42601): column target in UPDATE ... SET must not be table-qualified (DEF-001)',
        );
      }
      if (normalized.includes('SET "status" = $1')) {
        const post = this.posts.get(String(params[1]));
        if (!post) return { rows: [] };

        post.status = String(params[0]) as FakePostRecord['status'];
        post.updated_at = new Date();

        const endedAtMatch = normalized.match(/"ended_at" = \$(\d+)/);
        if (endedAtMatch) {
          const value = params[Number(endedAtMatch[1]) - 1];
          post.ended_at = value ? new Date(String(value)) : null;
        }

        const closeReasonMatch = normalized.match(/"close_reason" = \$(\d+)/);
        if (closeReasonMatch) {
          post.close_reason = (params[Number(closeReasonMatch[1]) - 1] as string) ?? null;
        }

        return { rows: [post] };
      }
    }

    if (normalized.startsWith('INSERT INTO "conversations"')) {
      const postId = String(params[0]);
      const lowId = String(params[1]);
      const highId = String(params[2]);

      const existing = this.conversations.find(
        (c) => c.post_id === postId && c.member_low_id === lowId && c.member_high_id === highId,
      );
      if (existing) {
        return { rows: [existing] };
      }

      const row: FakeConversationRecord = {
        id: randomUUID(),
        post_id: postId,
        member_low_id: lowId,
        member_high_id: highId,
        status: 'OPEN',
        last_message_at: null,
        created_at: new Date(),
      };
      this.conversations.push(row);
      return { rows: [row] };
    }

    if (
      normalized.includes('FROM "users" u') &&
      normalized.includes('WHERE u."id" = ANY($1::uuid[])')
    ) {
      const ids = params[0] as string[];
      const matched = ids
        .map((id) => this.users.get(id))
        .filter((u): u is FakeUserRecord => !!u)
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
      normalized.includes('COUNT(*)::int AS total') &&
      normalized.includes('FROM "conversations" c')
    ) {
      const userId = String(params[0]);
      const count = this.conversations.filter(
        (c) => c.member_low_id === userId || c.member_high_id === userId,
      ).length;
      return { rows: [{ total: count }] };
    }

    if (
      normalized.includes('FROM "conversations" c') &&
      normalized.includes('ORDER BY c."last_message_at"')
    ) {
      const userId = String(params[0]);
      const limit = Number(params[1]);
      const offset = Number(params[2]);

      const filtered = this.conversations
        .filter((c) => c.member_low_id === userId || c.member_high_id === userId)
        .map((c) => {
          const post = this.posts.get(c.post_id);
          const uLow = this.users.get(c.member_low_id);
          const uHigh = this.users.get(c.member_high_id);
          return {
            id: c.id,
            post_id: c.post_id,
            member_low_id: c.member_low_id,
            member_high_id: c.member_high_id,
            status: c.status,
            last_message_at: c.last_message_at,
            created_at: c.created_at,
            post_status: post?.status ?? 'ACTIVE',
            post_type: post?.post_type ?? 'SELL',
            low_id: uLow?.id ?? c.member_low_id,
            low_display_name: uLow?.display_name ?? 'Low',
            low_verification_status: uLow?.verification_status ?? 'APPROVED',
            low_reputation_score: uLow?.reputation_score ?? 5.0,
            low_province: uLow?.province ?? null,
            high_id: uHigh?.id ?? c.member_high_id,
            high_display_name: uHigh?.display_name ?? 'High',
            high_verification_status: uHigh?.verification_status ?? 'APPROVED',
            high_reputation_score: uHigh?.reputation_score ?? 5.0,
            high_province: uHigh?.province ?? null,
          };
        })
        .slice(offset, offset + limit);

      return { rows: filtered };
    }

    if (
      normalized.includes('FROM "conversations" c') &&
      normalized.includes('JOIN "posts" p') &&
      normalized.includes('WHERE c.id = $1')
    ) {
      const convId = String(params[0]);
      const conv = this.conversations.find((c) => c.id === convId);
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
      const convId = String(params[0]);
      const senderId = String(params[1]);
      const type = (normalized.includes("'TEXT'") ? 'TEXT' : 'ATTACHMENT') as
        | 'TEXT'
        | 'ATTACHMENT';
      const retentionDays =
        type === 'TEXT' ? Number(params[3]) : Number(params[2]);
      const content = type === 'TEXT' ? String(params[2]) : null;

      const row: FakeMessageRecord = {
        id: randomUUID(),
        conversation_id: convId,
        sender_id: senderId,
        type,
        content,
        created_at: new Date(),
        expires_at: new Date(Date.now() + retentionDays * 86400000),
      };
      this.messages.push(row);
      return { rows: [row] };
    }

    if (normalized.startsWith('INSERT INTO "attachments"')) {
      const msgId = String(params[0]);
      const storageKey = String(params[1]);
      const mimeType = String(params[2]);
      const sizeBytes = Number(params[3]);
      const retentionDays = Number(params[4]);

      const row: FakeAttachmentRecord = {
        id: randomUUID(),
        message_id: msgId,
        storage_key: storageKey,
        mime_type: mimeType,
        size_bytes: sizeBytes,
        expires_at: new Date(Date.now() + retentionDays * 86400000),
        status: 'ACTIVE',
      };
      this.attachments.push(row);
      return { rows: [row] };
    }

    if (normalized.startsWith('UPDATE "conversations" SET "last_message_at"')) {
      const convId = String(params[0]);
      const conv = this.conversations.find((c) => c.id === convId);
      if (conv) {
        conv.last_message_at = new Date();
      }
      return { rows: [] };
    }

    if (normalized.includes('FROM "messages" m') && normalized.includes('LEFT JOIN "attachments" a')) {
      const convId = String(params[0]);
      const limit = Number(params[1]);
      const offset = Number(params[2]);

      const rows = this.messages
        .filter((m) => m.conversation_id === convId)
        .slice(offset, offset + limit)
        .map((m) => {
          const att = this.attachments.find((a) => a.message_id === m.id);
          return {
            id: m.id,
            conversation_id: m.conversation_id,
            sender_id: m.sender_id,
            type: m.type,
            content: m.content,
            created_at: m.created_at,
            expires_at: m.expires_at,
            attachment_id: att?.id ?? null,
            attachment_storage_key: att?.storage_key ?? null,
            attachment_mime_type: att?.mime_type ?? null,
            attachment_size_bytes: att?.size_bytes ?? null,
            attachment_expires_at: att?.expires_at ?? null,
            attachment_status: att?.status ?? null,
          };
        });

      return { rows };
    }

    if (normalized.includes('COUNT(*)::int AS count FROM "messages"')) {
      const convId = String(params[0]);
      const count = this.messages.filter((m) => m.conversation_id === convId).length;
      return { rows: [{ count }] };
    }

    if (normalized.includes('FROM "attachments" a') && normalized.includes('JOIN "messages" m')) {
      const attId = String(params[0]);
      const convId = String(params[1]);
      const att = this.attachments.find((a) => a.id === attId);
      if (!att) return { rows: [] };

      const msg = this.messages.find((m) => m.id === att.message_id && m.conversation_id === convId);
      if (!msg) return { rows: [] };

      return {
        rows: [
          {
            id: att.id,
            message_id: att.message_id,
            storage_key: att.storage_key,
            mime_type: att.mime_type,
            size_bytes: att.size_bytes,
            expires_at: att.expires_at,
            status: att.status,
            conversation_id: convId,
          },
        ],
      };
    }

    // --- CleanupRetentionJob statements (AC1, AC2, AC5) ---

    if (
      normalized.startsWith('UPDATE "attachments"') &&
      normalized.includes(`SET "status" = 'EXPIRED'`)
    ) {
      const now = new Date();
      const affected = this.attachments.filter(
        (a) =>
          a.expires_at <= now &&
          a.status === 'ACTIVE' &&
          a.storage_key.startsWith('attachments/'),
      );
      for (const row of affected) {
        row.status = 'EXPIRED';
      }
      return { rows: affected.map((row) => ({ id: row.id })) };
    }

    if (
      normalized.startsWith('SELECT "id", "storage_key" FROM "attachments"') &&
      normalized.includes(`"status" = 'EXPIRED'`)
    ) {
      const now = new Date();
      const limit = Number(params[0]);
      const excluded = params.length > 1 ? new Set(params[1] as string[]) : new Set<string>();

      const rows = this.attachments
        .filter(
          (a) =>
            a.expires_at <= now &&
            a.status === 'EXPIRED' &&
            a.storage_key.startsWith('attachments/') &&
            !excluded.has(a.id),
        )
        .slice(0, limit)
        .map((a) => ({ id: a.id, storage_key: a.storage_key }));
      return { rows };
    }

    if (
      normalized.startsWith('UPDATE "attachments"') &&
      normalized.includes(`SET "status" = 'DELETED'`)
    ) {
      const ids = new Set(params[0] as string[]);
      for (const row of this.attachments) {
        if (ids.has(row.id)) {
          row.status = 'DELETED';
        }
      }
      return { rows: [] };
    }

    if (
      normalized.startsWith('UPDATE "messages"') &&
      normalized.includes(`SET "content" = NULL`)
    ) {
      const now = new Date();
      const affected = this.messages.filter(
        (m) => m.expires_at <= now && m.type === 'TEXT' && m.content !== null,
      );
      for (const row of affected) {
        row.content = null;
      }
      return { rows: affected.map((row) => ({ id: row.id })) };
    }

    if (normalized.startsWith('DELETE FROM "otp_verifications"')) {
      const threshold = new Date(Date.now() - 86400000);
      const expired = this.otpVerifications.filter((otp) => otp.expires_at <= threshold);
      this.otpVerifications = this.otpVerifications.filter((otp) => otp.expires_at > threshold);
      return { rows: expired.map((otp) => ({ id: otp.id })) };
    }

    return { rows: [] };
  }
}

describe('FR-12 / BR-11 Chat retention & cleanup (e2e)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  let job: CleanupRetentionJob;
  let storage: ChatAttachmentStorageService;
  const deletedStorageKeys: string[] = [];
  const fakeDb = new InMemoryPostgresForRetention();

  const sellerUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'seller-retention@student.ptithcm.edu.vn',
    display_name: 'Người Bán Retention',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 4.8,
    province: 'Hà Nội',
  };

  const buyerUser: FakeUserRecord = {
    id: randomUUID(),
    school_email: 'buyer-retention@student.ptithcm.edu.vn',
    display_name: 'Người Mua Retention',
    role: 'USER',
    verification_status: 'APPROVED',
    reputation_score: 5.0,
    province: 'TP. Hồ Chí Minh',
  };

  const sellPost: FakePostRecord = {
    id: randomUUID(),
    owner_id: sellerUser.id,
    post_type: 'SELL',
    title: 'Giáo trình Giải tích 2 (Retention)',
    description: 'Sách còn mới, không ghi chú.',
    category_id: 'TEXTBOOK',
    province: 'Hà Nội',
    status: 'ACTIVE',
    close_reason: null,
    ended_at: null,
    created_at: new Date('2026-12-01T08:00:00Z'),
    updated_at: new Date('2026-12-01T08:00:00Z'),
  };

  let buyerToken: string;
  let sellerToken: string;
  let conversationId: string;

  beforeAll(async () => {
    fakeDb.seedUser(sellerUser);
    fakeDb.seedUser(buyerUser);
    fakeDb.seedPost(sellPost);

    fakeDb.systemConfigs.set('chat_text_retention_days', '90');
    fakeDb.systemConfigs.set('chat_attachment_retention_days', '30');

    fakeDb.otpVerifications.push({
      id: randomUUID(),
      expires_at: new Date(Date.now() - 2 * 86400000),
    });

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        DatabaseModule,
        StorageModule,
        CategoriesModule,
        PostsModule,
        ChatModule,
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

    jwtService = moduleFixture.get<JwtService>(ACCESS_TOKEN_JWT);
    buyerToken = jwtService.sign({
      sub: buyerUser.id,
      email: buyerUser.school_email,
      role: buyerUser.role,
      verificationStatus: buyerUser.verification_status,
      typ: 'access',
    });
    sellerToken = jwtService.sign({
      sub: sellerUser.id,
      email: sellerUser.school_email,
      role: sellerUser.role,
      verificationStatus: sellerUser.verification_status,
      typ: 'access',
    });

    job = moduleFixture.get(CleanupRetentionJob);
    storage = moduleFixture.get(ChatAttachmentStorageService);
    jest
      .spyOn(storage, 'deleteAttachment')
      .mockImplementation(async (storageKey: string) => {
        deletedStorageKeys.push(storageKey);
        return true;
      });

    const convRes = await request(app.getHttpServer())
      .post('/api/v1/conversations')
      .set('Authorization', `Bearer ${buyerToken}`)
      .send({ postId: sellPost.id })
      .expect(201);
    conversationId = convRes.body.data.id;
  });

  afterAll(async () => {
    await app.close();
  });

  describe('AC1: Expired TEXT messages are masked before the cron and scrubbed by it', () => {
    it('returns content null before the job and NULL in DB after the job', async () => {
      const sendRes = await request(app.getHttpServer())
        .post(`/api/v1/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ content: 'Nội dung tin nhắn sẽ hết hạn' })
        .expect(201);

      const messageId = sendRes.body.data.id as string;
      const created = new Date(sendRes.body.data.createdAt);
      const expires = new Date(sendRes.body.data.expiresAt);
      // 90-day retention window computed from message.created_at.
      expect(
        Math.round((expires.getTime() - created.getTime()) / 86400000),
      ).toBe(90);

      const message = fakeDb.messages.find((m) => m.id === messageId);
      expect(message).toBeDefined();
      message!.expires_at = new Date(Date.now() - 60000);
      message!.created_at = new Date(Date.now() - 120 * 86400000);

      const beforeJob = await request(app.getHttpServer())
        .get(`/api/v1/conversations/${conversationId}/messages?page=1&limit=50`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(200);

      const masked = beforeJob.body.data.find((m: { id: string }) => m.id === messageId);
      expect(masked.content).toBeNull();
      // Real-time guard only masks the response; DB content is still untouched.
      expect(message!.content).toBe('Nội dung tin nhắn sẽ hết hạn');

      await job.runCleanupCycle();

      expect(fakeDb.messages.find((m) => m.id === messageId)?.content).toBeNull();
    });
  });

  describe('AC2 & AC3: Expired attachments are refused and physically deleted', () => {
    let attachmentMessageId: string;
    let attachmentId: string;
    let attachmentStorageKey: string;

    it('rejects download (409) and nulls downloadUrl before the job', async () => {
      const uploadRes = await request(app.getHttpServer())
        .post(`/api/v1/conversations/${conversationId}/attachments`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .attach('file', Buffer.from('%PDF-1.7 Retention'), 'tai-lieu-retention.pdf')
        .expect(201);

      attachmentMessageId = uploadRes.body.data.id;
      attachmentId = uploadRes.body.data.attachment.id;
      attachmentStorageKey = fakeDb.attachments.find((a) => a.id === attachmentId)!.storage_key;
      expect(attachmentStorageKey.startsWith('attachments/')).toBe(true);

      const created = new Date(uploadRes.body.data.createdAt);
      const expires = new Date(uploadRes.body.data.expiresAt);
      // 30-day retention window for chat attachments.
      expect(
        Math.round((expires.getTime() - created.getTime()) / 86400000),
      ).toBe(30);

      const message = fakeDb.messages.find((m) => m.id === attachmentMessageId)!;
      const attachment = fakeDb.attachments.find((a) => a.id === attachmentId)!;
      message.expires_at = new Date(Date.now() - 60000);
      attachment.expires_at = new Date(Date.now() - 60000);
      expect(attachment.status).toBe('ACTIVE');

      const downloadRes = await request(app.getHttpServer())
        .get(`/api/v1/conversations/${conversationId}/attachments/${attachmentId}/download`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(409);
      expect(downloadRes.body.error.code).toBe('ATTACHMENT_EXPIRED');

      const listRes = await request(app.getHttpServer())
        .get(`/api/v1/conversations/${conversationId}/messages?page=1&limit=50`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(200);

      const listed = listRes.body.data.find((m: { id: string }) => m.id === attachmentMessageId);
      expect(listed.attachment.status).toBe('EXPIRED');
      expect(listed.attachment.downloadUrl).toBeNull();
    });

    it('deletes the physical object and marks DELETED when the cron runs', async () => {
      await job.runCleanupCycle();

      expect(deletedStorageKeys).toContain(attachmentStorageKey);
      expect(fakeDb.attachments.find((a) => a.id === attachmentId)?.status).toBe('DELETED');

      const downloadRes = await request(app.getHttpServer())
        .get(`/api/v1/conversations/${conversationId}/attachments/${attachmentId}/download`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(409);
      expect(downloadRes.body.error.code).toBe('ATTACHMENT_EXPIRED');

      const listRes = await request(app.getHttpServer())
        .get(`/api/v1/conversations/${conversationId}/messages?page=1&limit=50`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(200);

      const listed = listRes.body.data.find((m: { id: string }) => m.id === attachmentMessageId);
      expect(listed.attachment.status).toBe('DELETED');
      expect(listed.attachment.downloadUrl).toBeNull();
    });
  });

  describe('AC4: Post lifecycle changes never alter message/attachment expiry', () => {
    it('keeps expires_at computed from created_at across real hide/activate/sold endpoints', async () => {
      const textRes = await request(app.getHttpServer())
        .post(`/api/v1/conversations/${conversationId}/messages`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ content: 'Tin nhắn còn hạn sau khi bài đăng kết thúc' })
        .expect(201);
      const textMessageId = textRes.body.data.id as string;

      const uploadRes = await request(app.getHttpServer())
        .post(`/api/v1/conversations/${conversationId}/attachments`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .attach('file', Buffer.from('%PDF-1.7 Active'), 'con-han.pdf')
        .expect(201);
      const activeAttachmentMessageId = uploadRes.body.data.id as string;

      const textExpiresAt = textRes.body.data.expiresAt as string;
      const attachmentExpiresAt = uploadRes.body.data.expiresAt as string;
      const attachmentFileExpiresAt = uploadRes.body.data.attachment.expiresAt as string;

      const assertRetentionUnchanged = async (expectedStatus: string) => {
        expect(fakeDb.posts.get(sellPost.id)?.status).toBe(expectedStatus);

        const listRes = await request(app.getHttpServer())
          .get(`/api/v1/conversations/${conversationId}/messages?page=1&limit=100`)
          .set('Authorization', `Bearer ${buyerToken}`)
          .expect(200);

        const textMessage = listRes.body.data.find(
          (m: { id: string }) => m.id === textMessageId,
        );
        const activeAttachment = listRes.body.data.find(
          (m: { id: string }) => m.id === activeAttachmentMessageId,
        );

        expect(textMessage.expiresAt).toBe(textExpiresAt);
        expect(textMessage.content).toBe('Tin nhắn còn hạn sau khi bài đăng kết thúc');
        expect(activeAttachment.expiresAt).toBe(attachmentExpiresAt);
        expect(activeAttachment.attachment.expiresAt).toBe(attachmentFileExpiresAt);
        expect(activeAttachment.attachment.status).toBe('ACTIVE');
        expect(activeAttachment.attachment.downloadUrl).not.toBeNull();
      };

      await assertRetentionUnchanged('ACTIVE');

      const hideRes = await request(app.getHttpServer())
        .post(`/api/v1/posts/${sellPost.id}/hide`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .expect(200);
      expect(hideRes.body.data.status).toBe('HIDDEN');
      expect(hideRes.body.data.endedAt).toBeUndefined();
      await assertRetentionUnchanged('HIDDEN');

      const activateRes = await request(app.getHttpServer())
        .post(`/api/v1/posts/${sellPost.id}/activate`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .expect(200);
      expect(activateRes.body.data.status).toBe('ACTIVE');
      await assertRetentionUnchanged('ACTIVE');

      const soldRes = await request(app.getHttpServer())
        .post(`/api/v1/posts/${sellPost.id}/sold`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .expect(200);
      expect(soldRes.body.data.status).toBe('SOLD');
      expect(typeof soldRes.body.data.endedAt).toBe('string');
      await assertRetentionUnchanged('SOLD');
    });

    it('keeps expires_at computed from created_at after closing a post (CMP-42)', async () => {
      const closablePost: FakePostRecord = {
        id: randomUUID(),
        owner_id: sellerUser.id,
        post_type: 'SELL',
        title: 'Bàn phím cơ (Close Retention)',
        description: 'Bàn phím kiểm thử đóng tin không đổi TTL chat.',
        category_id: 'ELECTRONICS',
        province: 'Hà Nội',
        status: 'ACTIVE',
        close_reason: null,
        ended_at: null,
        created_at: new Date('2026-12-02T08:00:00Z'),
        updated_at: new Date('2026-12-02T08:00:00Z'),
      };
      fakeDb.seedPost(closablePost);

      const convRes = await request(app.getHttpServer())
        .post('/api/v1/conversations')
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ postId: closablePost.id })
        .expect(201);
      const closeConvId = convRes.body.data.id as string;

      const textRes = await request(app.getHttpServer())
        .post(`/api/v1/conversations/${closeConvId}/messages`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .send({ content: 'Tin nhắn còn hạn khi đóng tin' })
        .expect(201);
      const uploadRes = await request(app.getHttpServer())
        .post(`/api/v1/conversations/${closeConvId}/attachments`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .attach('file', Buffer.from('%PDF-1.7 CloseCheck'), 'close-check.pdf')
        .expect(201);

      const textExpiresAt = textRes.body.data.expiresAt as string;
      const attachmentExpiresAt = uploadRes.body.data.expiresAt as string;
      const attachmentFileExpiresAt = uploadRes.body.data.attachment.expiresAt as string;

      const closeRes = await request(app.getHttpServer())
        .post(`/api/v1/posts/${closablePost.id}/close`)
        .set('Authorization', `Bearer ${sellerToken}`)
        .send({ reason: 'Chủ tin chủ động đóng bài đăng' })
        .expect(200);
      expect(closeRes.body.data.status).toBe('CLOSED');
      expect(typeof closeRes.body.data.endedAt).toBe('string');

      const listRes = await request(app.getHttpServer())
        .get(`/api/v1/conversations/${closeConvId}/messages?page=1&limit=100`)
        .set('Authorization', `Bearer ${buyerToken}`)
        .expect(200);
      const listedText = listRes.body.data.find(
        (m: { id: string }) => m.id === textRes.body.data.id,
      );
      const listedAttachment = listRes.body.data.find(
        (m: { id: string }) => m.id === uploadRes.body.data.id,
      );

      expect(listedText.expiresAt).toBe(textExpiresAt);
      expect(listedText.content).toBe('Tin nhắn còn hạn khi đóng tin');
      expect(listedAttachment.expiresAt).toBe(attachmentExpiresAt);
      expect(listedAttachment.attachment.expiresAt).toBe(attachmentFileExpiresAt);
      expect(listedAttachment.attachment.status).toBe('ACTIVE');
      expect(listedAttachment.attachment.downloadUrl).not.toBeNull();
    });
  });

  describe('AC5: Chat retention never touches post images or student evidences', () => {
    it('leaves post_images and student_evidences intact and only deletes attachments/ keys', async () => {
      const oldDate = new Date(Date.now() - 120 * 86400000);
      fakeDb.postImages.push({
        id: randomUUID(),
        storage_key: 'posts/post-1/0.jpg',
        created_at: oldDate,
      });
      fakeDb.studentEvidences.push({
        id: randomUUID(),
        storage_key: 'evidences/user-1/card.jpg',
        created_at: oldDate,
      });

      const imagesBefore = JSON.parse(JSON.stringify(fakeDb.postImages));
      const evidencesBefore = JSON.parse(JSON.stringify(fakeDb.studentEvidences));

      await job.runCleanupCycle();

      expect(fakeDb.protectedTablesQueried).toBe(false);
      expect(JSON.parse(JSON.stringify(fakeDb.postImages))).toEqual(imagesBefore);
      expect(JSON.parse(JSON.stringify(fakeDb.studentEvidences))).toEqual(evidencesBefore);
      expect(deletedStorageKeys.length).toBeGreaterThan(0);
      expect(deletedStorageKeys.every((key) => key.startsWith('attachments/'))).toBe(true);
    });
  });
});
