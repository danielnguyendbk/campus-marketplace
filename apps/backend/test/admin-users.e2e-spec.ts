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
import { UserModule } from '../src/modules/user/user.module';

class InMemoryPostgresForAdminUsers {
  public users = new Map<
    string,
    AdminUserRow & { province: string | null; deleted_at: Date | null }
  >();
  public auditLogs: Array<{
    actor_id: string;
    action: string;
    target_id: string;
    details: Record<string, unknown>;
  }> = [];
  public notifications: Array<{
    recipient_id: string;
    type: string;
    title: string;
    content: string;
  }> = [];

  reset() {
    this.users.clear();
    this.auditLogs = [];
    this.notifications = [];
  }

  async withTransaction<T>(cb: (client: unknown) => Promise<T>): Promise<T> {
    return cb({ query: this.query.bind(this) });
  }

  async query(sql: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    const norm = sql.replace(/\s+/g, ' ').trim();

    if (
      norm.includes('FROM "users"') &&
      norm.includes('WHERE "id" = $1 AND "deleted_at" IS NULL') &&
      norm.includes('SELECT "id", "school_email"')
    ) {
      const u = this.users.get(String(params[0]));
      if (!u || u.deleted_at) return { rows: [] };
      return { rows: [u] };
    }

    if (norm.includes('FROM "users" u') && norm.includes('WHERE u."id" = $1')) {
      const u = this.users.get(String(params[0]));
      if (!u || u.deleted_at) return { rows: [] };
      return {
        rows: [
          {
            id: u.id,
            school_email: u.school_email,
            display_name: u.display_name,
            phone_number: null,
            role: u.role,
            verification_status: u.verification_status,
            school: null,
            major: null,
            class_name: null,
            student_code: null,
            cohort: null,
            province: u.province,
            reputation_score: u.reputation_score,
            no_response_count: u.no_response_count,
            created_at: new Date(),
            updated_at: new Date(),
          },
        ],
      };
    }

    if (norm.startsWith('SELECT COUNT(*)::text AS "total" FROM "users"')) {
      const all = Array.from(this.users.values()).filter((u) => !u.deleted_at);
      const filtered =
        params.length > 0 ? all.filter((u) => u.verification_status === params[0]) : all;
      return { rows: [{ total: String(filtered.length) }] };
    }

    if (norm.includes('FROM "users"') && norm.includes('ORDER BY "created_at" DESC')) {
      const all = Array.from(this.users.values()).filter((u) => !u.deleted_at);
      const statusFilter = params.length === 3 ? String(params[0]) : undefined;
      const filtered = statusFilter
        ? all.filter((u) => u.verification_status === statusFilter)
        : all;
      const limit = Number(params[params.length - 2]);
      const offset = Number(params[params.length - 1]);
      return { rows: filtered.slice(offset, offset + limit) };
    }

    if (norm.startsWith('UPDATE "users" SET "verification_status" = $1')) {
      const u = this.users.get(String(params[1]));
      if (!u || u.deleted_at) return { rows: [] };
      u.verification_status = params[0] as VerificationStatus;
      return { rows: [u] };
    }

    if (norm.startsWith('INSERT INTO "audit_logs"')) {
      this.auditLogs.push({
        actor_id: String(params[0]),
        action: String(params[1]),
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
        reference_id: params[4] ? String(params[4]) : null,
        is_read: false,
        created_at: new Date(),
      };
      this.notifications.push(notif);
      return { rows: [notif] };
    }

    return { rows: [] };
  }
}

describe('Admin Users Management E2E (CMP-18)', () => {
  let app: INestApplication;
  let jwtService: JwtService;
  const fakeDb = new InMemoryPostgresForAdminUsers();

  const adminId = randomUUID();
  const studentId = randomUUID();
  const pendingId = randomUUID();

  const testAuthConfig: AuthConfig = {
    jwtSecret: 'cmp18-e2e-jwt-secret-at-least-32-chars-long!!',
    jwtExpiresInSeconds: 3600,
    otpHashSecret: 'cmp18-e2e-otp-hash-secret-32-chars-long!!',
    otpTicketSecret: 'cmp18-e2e-otp-ticket-secret-32-chars!!',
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
      imports: [DatabaseModule, AuthModule, UserModule, AdminUsersModule],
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
    fakeDb.users.set(studentId, {
      id: studentId,
      school_email: 'sv01@ptithcm.edu.vn',
      display_name: 'Sinh Viên 01',
      role: 'USER',
      verification_status: 'APPROVED',
      reputation_score: '4.9',
      no_response_count: 1,
      province: 'TP. Hồ Chí Minh',
      deleted_at: null,
    });
    fakeDb.users.set(pendingId, {
      id: pendingId,
      school_email: 'sv02@ptithcm.edu.vn',
      display_name: 'Sinh Viên 02',
      role: 'USER',
      verification_status: 'PENDING',
      reputation_score: '5.0',
      no_response_count: 0,
      province: null,
      deleted_at: null,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('blocks unauthenticated (401) and non-ADMIN USER (403) from /admin/users', async () => {
    const server = app.getHttpServer();
    await request(server).get('/api/v1/admin/users').expect(401);

    const userToken = signToken(studentId, 'USER', 'APPROVED');
    await request(server)
      .get('/api/v1/admin/users')
      .set('Authorization', `Bearer ${userToken}`)
      .expect(403);

    await request(server)
      .patch(`/api/v1/admin/users/${pendingId}/status`)
      .set('Authorization', `Bearer ${userToken}`)
      .send({ verificationStatus: 'SUSPENDED', reason: 'Unauthorized attempt' })
      .expect(403);
  });

  it('lists and filters users by verificationStatus adhering strictly to AdminUserPage schema', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');

    const res = await request(server)
      .get('/api/v1/admin/users?status=APPROVED&page=1&limit=10')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    expect(res.body.success).toBe(true);
    expect(res.body.meta).toEqual({ page: 1, limit: 10, total: 2, totalPages: 1 });
    expect(res.body.data).toHaveLength(2);
    expect(Object.keys(res.body.data[0]).sort()).toEqual([
      'displayName',
      'id',
      'noResponseCount',
      'reputationScore',
      'role',
      'schoolEmail',
      'verificationStatus',
    ]);
  });

  it('suspends and unlocks a user, immediately reflecting status in live permissions on /me, audit_logs, and notifications', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');
    const studentToken = signToken(studentId, 'USER', 'APPROVED');

    await request(server)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);

    const suspendRes = await request(server)
      .patch(`/api/v1/admin/users/${studentId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        verificationStatus: 'SUSPENDED',
        reason: 'Đăng tin gian lận',
      })
      .expect(200);

    expect(suspendRes.body.data.verificationStatus).toBe('SUSPENDED');
    expect(fakeDb.auditLogs).toHaveLength(1);
    expect(fakeDb.auditLogs[0].action).toBe('ADMIN_SUSPEND_USER');
    expect(fakeDb.notifications).toHaveLength(1);
    expect(fakeDb.notifications[0].recipient_id).toBe(studentId);

    // Existing JWT is immediately rejected with 403 ACCOUNT_SUSPENDED
    const meSuspended = await request(server)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);
    expect(meSuspended.body.error.code).toBe('ACCOUNT_SUSPENDED');

    // Unlock account -> APPROVED restores access cleanly
    await request(server)
      .patch(`/api/v1/admin/users/${studentId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        verificationStatus: 'APPROVED',
        reason: 'Đã xác minh giải trình',
      })
      .expect(200);

    await request(server)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
  });

  it('rejects invalid UUID, self-modification, and extra unknown body properties', async () => {
    const server = app.getHttpServer();
    const adminToken = signToken(adminId, 'ADMIN', 'APPROVED');

    await request(server)
      .patch('/api/v1/admin/users/not-a-uuid/status')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verificationStatus: 'SUSPENDED', reason: 'Test' })
      .expect(400);

    await request(server)
      .patch(`/api/v1/admin/users/${adminId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verificationStatus: 'SUSPENDED', reason: 'Self lock' })
      .expect(409);

    await request(server)
      .patch(`/api/v1/admin/users/${studentId}/status`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ verificationStatus: 'SUSPENDED', reason: 'Test', extra: 'nope' })
      .expect(400);
  });
});

