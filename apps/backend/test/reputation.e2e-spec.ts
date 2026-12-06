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
import { ReputationEvaluationJob } from '../src/jobs/reputation-evaluation.job';
import {
  ACCESS_TOKEN_JWT,
  UserRole,
  VerificationStatus,
} from '../src/modules/auth/auth.types';
import { CategoriesModule } from '../src/modules/categories/categories.module';
import { PostsModule } from '../src/modules/posts/posts.module';
import { PostStatus, PostType } from '../src/modules/posts/posts.types';
import { ReputationModule } from '../src/modules/reputation/reputation.module';
import { ReputationEventRow } from '../src/modules/reputation/reputation.types';
import {
  ReportReasonCode,
  ReportRow,
  ReportStatus,
} from '../src/modules/reports/reports.types';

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

class InMemoryPostgresForReputation {
  public users = new Map<string, FakeUserRecord>();
  public posts = new Map<string, FakePostRecord>();
  public sellDetails = new Map<
    string,
    { price: string; condition: string; allow_phone_reveal: boolean }
  >();
  public reports: ReportRow[] = [];
  public reputationEvents: ReputationEventRow[] = [];
  public systemConfigs = new Map<string, string>();
  public auditLogs: Array<{
    actor_type: string;
    actor_id: string | null;
    action: string;
    target_type: string;
    target_id: string;
    details: Record<string, unknown>;
  }> = [];

  seedUser(user: FakeUserRecord) {
    this.users.set(user.id, user);
  }

  seedPost(post: FakePostRecord) {
    this.posts.set(post.id, post);
    this.sellDetails.set(post.id, {
      price: '80000.00',
      condition: 'Mới 95%',
      allow_phone_reveal: true,
    });
  }

  seedReport(report: ReportRow) {
    this.reports.push(report);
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
      normalized.startsWith('SELECT "id", "school_email"') &&
      normalized.includes('FROM "users"') &&
      normalized.includes('WHERE "id" = $1 AND "deleted_at" IS NULL')
    ) {
      const user = this.users.get(String(params[0]));
      return { rows: user && user.deleted_at === null ? [user] : [] };
    }

    if (normalized.includes('FROM "users"') && normalized.includes('FOR UPDATE')) {
      const user = this.users.get(String(params[0]));
      if (!user || user.deleted_at !== null) {
        return { rows: [] };
      }
      return {
        rows: [
          {
            id: user.id,
            reputation_score: user.reputation_score.toFixed(1),
            no_response_count: user.no_response_count,
            verification_status: user.verification_status,
          },
        ],
      };
    }

    if (normalized.includes('FROM "system_configs"')) {
      const value = this.systemConfigs.get(String(params[0]));
      return { rows: value === undefined ? [] : [{ config_value: value }] };
    }

    if (normalized.includes('HAVING COUNT(*) >= $1')) {
      const thresholdK = Number(params[0]);
      const limit = Number(params[1]);
      const deduped = new Map<string, ReportRow>();
      for (const report of this.sortedNoResponseReports()) {
        const key = [
          report.seller_id,
          report.buyer_id,
          report.post_id,
          report.reason_code,
        ].join('|');
        if (!deduped.has(key)) {
          deduped.set(key, report);
        }
      }

      const bySeller = new Map<string, ReportRow[]>();
      for (const report of deduped.values()) {
        // Mirror the SQL: dedupe first, THEN drop already-counted reports, so a
        // duplicate whose earliest sibling was counted never re-enters a cycle.
        if (report.reputation_event_id !== null) {
          continue;
        }
        const list = bySeller.get(report.seller_id) ?? [];
        list.push(report);
        bySeller.set(report.seller_id, list);
      }

      const candidates = Array.from(bySeller.entries())
        .filter(([, list]) => list.length >= thresholdK)
        .sort((a, b) => {
          const earliestA = Math.min(
            ...a[1].map((r) => new Date(r.created_at).getTime()),
          );
          const earliestB = Math.min(
            ...b[1].map((r) => new Date(r.created_at).getTime()),
          );
          return earliestA - earliestB || a[0].localeCompare(b[0]);
        })
        .slice(0, limit)
        .map(([sellerId]) => ({ seller_id: sellerId }));

      return { rows: candidates };
    }

    if (
      normalized.includes('PARTITION BY r."buyer_id", r."post_id", r."reason_code"')
    ) {
      const sellerId = String(params[0]);
      const deduped = new Map<string, ReportRow>();
      for (const report of this.sortedNoResponseReports().filter(
        (r) => r.seller_id === sellerId,
      )) {
        const key = [report.buyer_id, report.post_id, report.reason_code].join(
          '|',
        );
        if (!deduped.has(key)) {
          deduped.set(key, report);
        }
      }

      return {
        rows: Array.from(deduped.values())
          .filter((report) => report.reputation_event_id === null)
          .map((report) => ({
            id: report.id,
            seller_id: report.seller_id,
            created_at: report.created_at,
          })),
      };
    }

    if (normalized.includes('"owner_reputation_score"')) {
      const post = this.posts.get(String(params[0]));
      if (!post || post.deleted_at !== null) {
        return { rows: [] };
      }
      const owner = this.users.get(post.owner_id);
      if (!owner || owner.deleted_at !== null) {
        return { rows: [] };
      }
      const sellDetail = this.sellDetails.get(post.id);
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
            close_reason: null,
            ended_at: null,
            created_at: post.created_at,
            updated_at: post.updated_at,
            owner_display_name: owner.display_name,
            owner_verification_status: owner.verification_status,
            owner_reputation_score: owner.reputation_score.toFixed(1),
            owner_province: owner.province,
            price: sellDetail?.price ?? null,
            condition: sellDetail?.condition ?? null,
            allow_phone_reveal: sellDetail?.allow_phone_reveal ?? null,
            budget_min: null,
            budget_max: null,
          },
        ],
      };
    }

    if (normalized.includes('FROM "post_images"')) {
      return { rows: [] };
    }

    if (normalized.startsWith('INSERT INTO "reputation_events"')) {
      const reportCycleKey = String(params[1]);
      if (
        this.reputationEvents.some(
          (event) => event.report_cycle_key === reportCycleKey,
        )
      ) {
        return { rows: [] };
      }
      const event: ReputationEventRow = {
        id: randomUUID(),
        seller_id: String(params[0]),
        report_cycle_key: reportCycleKey,
        delta: Number(params[2]).toFixed(1),
        before_score: Number(params[3]).toFixed(1),
        after_score: Number(params[4]).toFixed(1),
        reason: String(params[5]),
        created_at: new Date(),
      };
      this.reputationEvents.push(event);
      return { rows: [event] };
    }

    if (normalized.startsWith('UPDATE "reports" SET "reputation_event_id"')) {
      const eventId = String(params[0]);
      const reportIds = params[1] as string[];
      const linked: Array<{ id: string }> = [];
      for (const report of this.reports) {
        if (
          reportIds.includes(report.id) &&
          report.status === 'NO_RESPONSE' &&
          report.reputation_event_id === null
        ) {
          report.reputation_event_id = eventId;
          linked.push({ id: report.id });
        }
      }
      return { rows: linked };
    }

    if (normalized.startsWith('UPDATE "users" SET "reputation_score"')) {
      const user = this.users.get(String(params[1]));
      if (user && user.deleted_at === null) {
        user.reputation_score = Number(params[0]);
      }
      return { rows: [] };
    }

    if (normalized.startsWith('INSERT INTO "audit_logs"')) {
      this.auditLogs.push({
        actor_type: 'SYSTEM',
        actor_id: null,
        action: 'REPUTATION_DEDUCTED',
        target_type: 'REPUTATION_EVENT',
        target_id: String(params[0]),
        details: JSON.parse(String(params[1])),
      });
      return { rows: [] };
    }

    if (
      normalized.startsWith('SELECT COUNT(*)::int AS "total"') &&
      normalized.includes('FROM "reputation_events"')
    ) {
      const events = this.filteredEvents(params);
      return { rows: [{ total: events.length }] };
    }

    if (normalized.includes('FROM "reputation_events"')) {
      const events = this.filteredEvents(params.slice(0, -2)).sort(
        (a, b) =>
          new Date(b.created_at).getTime() -
            new Date(a.created_at).getTime() ||
          b.id.localeCompare(a.id),
      );
      const limit = Number(params[params.length - 2]);
      const offset = Number(params[params.length - 1]);
      return { rows: events.slice(offset, offset + limit) };
    }

    throw new Error(`Unexpected SQL in reputation e2e fake: ${normalized}`);
  }

  private sortedNoResponseReports(): ReportRow[] {
    return this.reports
      .filter(
        (report) =>
          report.status === 'NO_RESPONSE' &&
          report.buyer_id !== report.seller_id &&
          this.users.has(report.seller_id) &&
          this.users.get(report.seller_id)!.deleted_at === null,
      )
      .sort(
        (a, b) =>
          new Date(a.created_at).getTime() -
            new Date(b.created_at).getTime() ||
          a.id.localeCompare(b.id),
      );
  }

  private filteredEvents(params: unknown[]): ReputationEventRow[] {
    if (params.length !== 1) {
      return [...this.reputationEvents];
    }
    return this.reputationEvents.filter(
      (event) => event.seller_id === String(params[0]),
    );
  }
}

describe('Reputation engine (CMP-24) E2E', () => {
  let app: INestApplication;
  let fakeDb: InMemoryPostgresForReputation;
  let evaluationJob: ReputationEvaluationJob;
  let adminToken: string;
  let studentToken: string;
  let pendingToken: string;

  const sellerId = randomUUID();
  const adminId = randomUUID();
  const studentId = randomUUID();
  const pendingId = randomUUID();
  const postId = randomUUID();

  let reportClock = 0;

  const seedUser = (
    id: string,
    overrides: Partial<FakeUserRecord> = {},
  ): FakeUserRecord => {
    const user: FakeUserRecord = {
      id,
      school_email: `${id}@ptithcm.edu.vn`,
      display_name: `Người dùng ${id.slice(0, 4)}`,
      phone_number: '0901234567',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: 5.0,
      no_response_count: 0,
      province: 'TP. Hồ Chí Minh',
      deleted_at: null,
      ...overrides,
    };
    fakeDb.seedUser(user);
    return user;
  };

  const seedReport = (
    params: {
      sellerId?: string;
      buyerId?: string;
      postId?: string;
      reasonCode?: ReportReasonCode;
      status?: ReportStatus;
      reputationEventId?: string | null;
    } = {},
  ): ReportRow => {
    reportClock += 1;
    const report: ReportRow = {
      id: randomUUID(),
      buyer_id: params.buyerId ?? randomUUID(),
      seller_id: params.sellerId ?? sellerId,
      post_id: params.postId ?? randomUUID(),
      reason_code: params.reasonCode ?? 'MISLEADING_INFO',
      description: 'Mô tả không đúng thực tế.',
      status: params.status ?? 'NO_RESPONSE',
      response_deadline_at: new Date('2026-12-01T00:00:00Z'),
      seller_response: null,
      seller_evidence_keys: [],
      seller_responded_at: null,
      resolved_by: null,
      resolution_note: null,
      is_early_reviewed: false,
      reputation_event_id: params.reputationEventId ?? null,
      created_at: new Date(Date.UTC(2026, 11, 1, 0, reportClock)),
      resolved_at: null,
    };
    fakeDb.seedReport(report);
    return report;
  };

  const signToken = (
    jwtService: JwtService,
    id: string,
    role: UserRole,
    verificationStatus: VerificationStatus,
  ) =>
    jwtService.sign({
      sub: id,
      email: `${id}@ptithcm.edu.vn`,
      role,
      verificationStatus,
      typ: 'access',
    });

  beforeAll(async () => {
    fakeDb = new InMemoryPostgresForReputation();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [
        DatabaseModule,
        StorageModule,
        CategoriesModule,
        PostsModule,
        ReputationModule,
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

    evaluationJob = moduleFixture.get(ReputationEvaluationJob);
    const accessJwt = moduleFixture.get<JwtService>(ACCESS_TOKEN_JWT);

    adminToken = signToken(accessJwt, adminId, 'ADMIN', 'APPROVED');
    studentToken = signToken(accessJwt, studentId, 'USER', 'APPROVED');
    pendingToken = signToken(accessJwt, pendingId, 'USER', 'PENDING');
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  beforeEach(() => {
    fakeDb.users.clear();
    fakeDb.posts.clear();
    fakeDb.sellDetails.clear();
    fakeDb.reports = [];
    fakeDb.reputationEvents = [];
    fakeDb.systemConfigs.clear();
    fakeDb.auditLogs = [];
    reportClock = 0;

    seedUser(sellerId);
    seedUser(adminId, {
      role: 'ADMIN',
      school_email: 'admin@ptithcm.edu.vn',
    });
    seedUser(studentId, { school_email: 'sv01@ptithcm.edu.vn' });
    seedUser(pendingId, {
      school_email: 'sv02@ptithcm.edu.vn',
      verification_status: 'PENDING',
    });

    fakeDb.seedPost({
      id: postId,
      owner_id: sellerId,
      post_type: 'SELL',
      title: 'Bán giáo trình Mạng máy tính',
      description: 'Sách còn mới, không ghi chú.',
      category_id: 'TEXTBOOK',
      province: 'TP. Hồ Chí Minh',
      status: 'ACTIVE',
      created_at: new Date('2026-12-01T08:00:00Z'),
      updated_at: new Date('2026-12-01T08:00:00Z'),
      deleted_at: null,
    });
  });

  it('AC1: an APPROVED seller starts at 5.0 and only the system score is exposed', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/v1/posts/${postId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);

    expect(Object.keys(res.body).sort()).toEqual([
      'data',
      'success',
      'timestamp',
    ]);
    expect(res.body.data.owner.reputationScore).toBe(5);
    expect(res.body.data.owner.reputationScore).toBeGreaterThanOrEqual(0);
    expect(res.body.data.owner.reputationScore).toBeLessThanOrEqual(5);

    const serialized = JSON.stringify(res.body.data.owner);
    expect(serialized).not.toContain('rating');
    expect(serialized).not.toContain('review');
  });

  it('AC2: deducts 0.1 per complete cycle of K (default 3) valid NO_RESPONSE reports', async () => {
    seedReport({ buyerId: randomUUID(), postId: randomUUID() });
    seedReport({ buyerId: randomUUID(), postId: randomUUID() });

    let summary = await evaluationJob.runEvaluationCycle();
    expect(summary.eventsCreated).toBe(0);
    expect(fakeDb.users.get(sellerId)!.reputation_score).toBe(5);
    expect(fakeDb.reputationEvents).toHaveLength(0);

    seedReport({ buyerId: randomUUID(), postId: randomUUID() });
    summary = await evaluationJob.runEvaluationCycle();

    expect(summary.skippedDueToLock).toBe(false);
    expect(summary.thresholdK).toBe(3);
    expect(summary.eventsCreated).toBe(1);
    expect(summary.reportsLinked).toBe(3);

    const seller = fakeDb.users.get(sellerId)!;
    expect(seller.reputation_score).toBe(4.9);
    expect(seller.verification_status).toBe('APPROVED');
    expect(seller.no_response_count).toBe(0);

    expect(fakeDb.reputationEvents).toHaveLength(1);
    const event = fakeDb.reputationEvents[0];
    expect(Number(event.delta)).toBe(-0.1);
    expect(Number(event.before_score)).toBe(5);
    expect(Number(event.after_score)).toBe(4.9);
    expect(event.report_cycle_key).toContain(`no_response:${sellerId}:k3:`);

    const linkedReports = fakeDb.reports.filter(
      (report) => report.reputation_event_id === event.id,
    );
    expect(linkedReports).toHaveLength(3);

    expect(fakeDb.auditLogs).toHaveLength(1);
    expect(fakeDb.auditLogs[0]).toEqual(
      expect.objectContaining({
        actor_type: 'SYSTEM',
        actor_id: null,
        action: 'REPUTATION_DEDUCTED',
        target_type: 'REPUTATION_EVENT',
        target_id: event.id,
      }),
    );

    const detail = await request(app.getHttpServer())
      .get(`/api/v1/posts/${postId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(detail.body.data.owner.reputationScore).toBe(4.9);
  });

  it('AC2: honours K = 4, K = 5, and falls back to K = 3 for invalid config', async () => {
    const seller4Id = randomUUID();
    const seller5Id = randomUUID();
    const fallbackSellerId = randomUUID();
    seedUser(seller4Id, { school_email: 'svk4@ptithcm.edu.vn' });
    seedUser(seller5Id, { school_email: 'svk5@ptithcm.edu.vn' });
    seedUser(fallbackSellerId, {
      school_email: 'svfallback@ptithcm.edu.vn',
    });

    fakeDb.systemConfigs.set('reputation_no_response_threshold_k', '4');
    for (let index = 0; index < 4; index += 1) {
      seedReport({ sellerId: seller4Id });
    }
    let summary = await evaluationJob.runEvaluationCycle();
    expect(summary.thresholdK).toBe(4);
    expect(fakeDb.users.get(seller4Id)!.reputation_score).toBe(4.9);
    expect(
      fakeDb.reputationEvents.filter(
        (event) => event.seller_id === seller4Id,
      ),
    ).toHaveLength(1);

    fakeDb.reports = [];
    fakeDb.reputationEvents = [];
    fakeDb.systemConfigs.set('reputation_no_response_threshold_k', '5');
    for (let index = 0; index < 5; index += 1) {
      seedReport({ sellerId: seller5Id });
    }
    summary = await evaluationJob.runEvaluationCycle();
    expect(summary.thresholdK).toBe(5);
    expect(fakeDb.users.get(seller5Id)!.reputation_score).toBe(4.9);
    expect(
      fakeDb.reputationEvents.filter(
        (event) => event.seller_id === seller5Id,
      ),
    ).toHaveLength(1);

    fakeDb.reports = [];
    fakeDb.reputationEvents = [];
    fakeDb.systemConfigs.set('reputation_no_response_threshold_k', '6');
    for (let index = 0; index < 3; index += 1) {
      seedReport({ sellerId: fallbackSellerId });
    }
    summary = await evaluationJob.runEvaluationCycle();
    expect(summary.thresholdK).toBe(3);
    expect(fakeDb.users.get(fallbackSellerId)!.reputation_score).toBe(4.9);
  });

  it('AC3: replays of the job never deduct twice for the same cycle', async () => {
    for (let index = 0; index < 3; index += 1) {
      seedReport({ sellerId });
    }

    await evaluationJob.runEvaluationCycle();
    await evaluationJob.runEvaluationCycle();
    await evaluationJob.runEvaluationCycle();

    expect(fakeDb.users.get(sellerId)!.reputation_score).toBe(4.9);
    expect(fakeDb.reputationEvents).toHaveLength(1);
    expect(fakeDb.auditLogs).toHaveLength(1);
  });

  it('AC4: duplicated, dismissed, under-review, awaiting, and already-counted reports never form a cycle', async () => {
    const buyerId = randomUUID();
    const sharedPostId = randomUUID();
    const reasonCode: ReportReasonCode = 'STALE_SOLD_POST';
    const previousEventId = randomUUID();

    seedReport({ buyerId, postId: sharedPostId, reasonCode });
    seedReport({ buyerId, postId: sharedPostId, reasonCode });
    seedReport({ buyerId, postId: sharedPostId, reasonCode });
    seedReport({ buyerId: randomUUID(), status: 'DISMISSED' });
    seedReport({ buyerId: randomUUID(), status: 'UNDER_REVIEW' });
    seedReport({ buyerId: randomUUID(), status: 'WAITING_SELLER_RESPONSE' });
    seedReport({
      buyerId: randomUUID(),
      reputationEventId: previousEventId,
    });

    const summary = await evaluationJob.runEvaluationCycle();

    expect(summary.thresholdK).toBe(3);
    expect(summary.eventsCreated).toBe(0);
    expect(fakeDb.users.get(sellerId)!.reputation_score).toBe(5);
    expect(fakeDb.reputationEvents).toHaveLength(0);
    expect(fakeDb.auditLogs).toHaveLength(0);
  });

  it('AC4 regression: a duplicate of an already-counted report never re-ranks into a later cycle', async () => {
    const buyerId = randomUUID();
    const sharedPostId = randomUUID();
    const reasonCode: ReportReasonCode = 'STALE_SOLD_POST';

    // Cycle 1: r1 + duplicate r1_dup (same buyer/post/reason) + r2 + r3
    const r1 = seedReport({ buyerId, postId: sharedPostId, reasonCode });
    const duplicate = seedReport({ buyerId, postId: sharedPostId, reasonCode });
    seedReport({ buyerId: randomUUID(), postId: randomUUID() });
    seedReport({ buyerId: randomUUID(), postId: randomUUID() });

    let summary = await evaluationJob.runEvaluationCycle();
    expect(summary.eventsCreated).toBe(1);
    expect(summary.reportsLinked).toBe(3);
    expect(fakeDb.users.get(sellerId)!.reputation_score).toBe(4.9);
    expect(fakeDb.reputationEvents).toHaveLength(1);
    expect(r1.reputation_event_id).not.toBeNull();
    expect(duplicate.reputation_event_id).toBeNull();

    // Cycle 2: only 2 new valid reports. The leftover duplicate must NOT be
    // counted again, so the score stays at 4.9 and no new event is created.
    seedReport({ buyerId: randomUUID(), postId: randomUUID() });
    seedReport({ buyerId: randomUUID(), postId: randomUUID() });

    summary = await evaluationJob.runEvaluationCycle();
    expect(summary.eventsCreated).toBe(0);
    expect(fakeDb.users.get(sellerId)!.reputation_score).toBe(4.9);
    expect(fakeDb.reputationEvents).toHaveLength(1);
    expect(duplicate.reputation_event_id).toBeNull();

    // Cycle 3: a third brand-new report completes the next cycle → 4.9 → 4.8
    seedReport({ buyerId: randomUUID(), postId: randomUUID() });

    summary = await evaluationJob.runEvaluationCycle();
    expect(summary.eventsCreated).toBe(1);
    expect(summary.reportsLinked).toBe(3);
    expect(fakeDb.users.get(sellerId)!.reputation_score).toBe(4.8);
    expect(fakeDb.reputationEvents).toHaveLength(2);
    expect(duplicate.reputation_event_id).toBeNull();
  });

  it('AC1/BR-18: clamps deductions at the 0.0 floor without suspending the account', async () => {
    fakeDb.users.get(sellerId)!.reputation_score = 0.1;

    for (let index = 0; index < 6; index += 1) {
      seedReport({ sellerId });
    }

    const summary = await evaluationJob.runEvaluationCycle();

    expect(summary.eventsCreated).toBe(2);
    expect(summary.reportsLinked).toBe(6);
    expect(fakeDb.reputationEvents).toHaveLength(2);

    const [firstEvent, secondEvent] = fakeDb.reputationEvents;
    expect(Number(firstEvent.before_score)).toBe(0.1);
    expect(Number(firstEvent.after_score)).toBe(0);
    expect(Number(firstEvent.delta)).toBe(-0.1);
    expect(Number(secondEvent.before_score)).toBe(0);
    expect(Number(secondEvent.after_score)).toBe(0);
    expect(Number(secondEvent.delta)).toBe(0);

    const seller = fakeDb.users.get(sellerId)!;
    expect(seller.reputation_score).toBe(0);
    expect(seller.verification_status).toBe('APPROVED');
    expect(
      fakeDb.reports.every((report) => report.reputation_event_id !== null),
    ).toBe(true);
  });

  it('AC5: admin reads reputation events read-only while guests and students are blocked', async () => {
    for (let index = 0; index < 3; index += 1) {
      seedReport({ sellerId });
    }
    await evaluationJob.runEvaluationCycle();

    await request(app.getHttpServer())
      .get('/api/v1/admin/reputation-events')
      .expect(401);

    await request(app.getHttpServer())
      .get('/api/v1/admin/reputation-events')
      .set('Authorization', `Bearer ${pendingToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .get('/api/v1/admin/reputation-events')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);

    const listRes = await request(app.getHttpServer())
      .get('/api/v1/admin/reputation-events?page=1&limit=10')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(Object.keys(listRes.body).sort()).toEqual([
      'data',
      'meta',
      'success',
      'timestamp',
    ]);
    expect(listRes.body.success).toBe(true);
    expect(listRes.body.meta).toEqual({
      page: 1,
      limit: 10,
      total: 1,
      totalPages: 1,
    });
    expect(listRes.body.data).toHaveLength(1);
    expect(Object.keys(listRes.body.data[0]).sort()).toEqual([
      'afterScore',
      'beforeScore',
      'createdAt',
      'delta',
      'id',
      'reason',
      'reportCycleKey',
      'sellerId',
    ]);
    expect(listRes.body.data[0]).toEqual(
      expect.objectContaining({
        sellerId,
        delta: -0.1,
        beforeScore: 5,
        afterScore: 4.9,
      }),
    );
    expect(JSON.stringify(listRes.body)).not.toContain('rating');

    const filteredRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/reputation-events?sellerId=${sellerId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(filteredRes.body.meta.total).toBe(1);

    const emptyRes = await request(app.getHttpServer())
      .get(`/api/v1/admin/reputation-events?sellerId=${randomUUID()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(emptyRes.body.data).toEqual([]);
    expect(emptyRes.body.meta.total).toBe(0);

    const pagedRes = await request(app.getHttpServer())
      .get('/api/v1/admin/reputation-events?page=2&limit=1')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(pagedRes.body.data).toEqual([]);
    expect(pagedRes.body.meta).toEqual({
      page: 2,
      limit: 1,
      total: 1,
      totalPages: 1,
    });

    await request(app.getHttpServer())
      .post('/api/v1/admin/reputation-events')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ sellerId, delta: 1 })
      .expect(404);

    await request(app.getHttpServer())
      .delete(`/api/v1/admin/reputation-events/${randomUUID()}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(404);

    const detailRes = await request(app.getHttpServer())
      .get(`/api/v1/posts/${postId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(detailRes.body.data.owner.reputationScore).toBe(4.9);
    expect(JSON.stringify(detailRes.body.data)).not.toContain('rating');
    expect(JSON.stringify(detailRes.body.data)).not.toContain('reviews');
  });
});
