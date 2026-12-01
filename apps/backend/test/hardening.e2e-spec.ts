import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AllExceptionsFilter } from '../src/common/filters/http-exception.filter';
import { ThrottleGuard } from '../src/common/guards/throttle.guard';
import { TransformInterceptor } from '../src/common/interceptors/transform.interceptor';
import { createValidationPipe } from '../src/common/pipes/validation.pipe';
import { AuthConfig } from '../src/config/env.config';
import { AuthModule } from '../src/modules/auth/auth.module';
import { AUTH_CONFIG } from '../src/modules/auth/auth.types';
import { MailService } from '../src/modules/auth/mail/mail.service';
import { OtpRepository } from '../src/modules/auth/repositories/otp.repository';
import { UserRepository } from '../src/modules/auth/repositories/user.repository';

describe('Hardening & IP Rate Limiting (e2e) — BE-01-T10 / CMP-22', () => {
  let app: INestApplication;

  const testAuthConfig: AuthConfig = {
    jwtSecret: 'hardening-e2e-jwt-secret-at-least-32-chars!!',
    jwtExpiresInSeconds: 3600,
    otpHashSecret: 'hardening-e2e-otp-hash-secret-32-chars!!',
    otpTicketSecret: 'hardening-e2e-otp-ticket-secret-32-chars!!',
    otpTtlSeconds: 600,
    otpMaxAttempts: 5,
    otpResendCooldownSeconds: 60,
    otpMaxPerHour: 5,
    allowedSchoolDomains: ['edu.vn'],
    bcryptSaltRounds: 4,
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AuthModule],
    })
      .overrideProvider(AUTH_CONFIG)
      .useValue(testAuthConfig)
      .overrideProvider(OtpRepository)
      .useValue({
        getSendStats: jest.fn().mockResolvedValue({ lastHourCount: 0, lastSentAt: null }),
        expireActiveByEmail: jest.fn().mockResolvedValue(undefined),
        createOtp: jest.fn().mockResolvedValue({ id: 'otp-1' }),
        expireById: jest.fn().mockResolvedValue(undefined),
      })
      .overrideProvider(UserRepository)
      .useValue({
        existsByEmail: jest.fn().mockResolvedValue(true),
        findActiveByEmail: jest.fn().mockResolvedValue(null),
      })
      .overrideProvider(MailService)
      .useValue({ sendOtpEmail: jest.fn().mockResolvedValue(undefined) })
      .compile();

    app = moduleFixture.createNestApplication();
    const expressApp = app.getHttpAdapter().getInstance() as { set?: (k: string, v: unknown) => void };
    expressApp.set?.('trust proxy', 1);
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(createValidationPipe());
    app.useGlobalInterceptors(new TransformInterceptor());
    app.useGlobalFilters(new AllExceptionsFilter());

    await app.init();
  });

  beforeEach(() => {
    app.get(ThrottleGuard).reset();
  });

  afterAll(async () => {
    await app.close();
  });

  it('blocks POST /api/v1/auth/request-otp after 3 requests per 10 minutes per IP with 429 ErrorEnvelope', async () => {
    const server = app.getHttpServer();
    for (let i = 1; i <= 3; i++) {
      const ok = await request(server)
        .post('/api/v1/auth/request-otp')
        .set('X-Forwarded-For', '203.0.113.10')
        .send({ email: `sv0${i}@ptithcm.edu.vn` });
      expect(ok.status).toBe(200);
    }

    const blocked = await request(server)
      .post('/api/v1/auth/request-otp')
      .set('X-Forwarded-For', '203.0.113.10')
      .send({ email: 'sv04@ptithcm.edu.vn' });

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('OTP_RATE_LIMITED');
    expect(Object.keys(blocked.body).sort()).toEqual(['error']);
    expect(blocked.headers['retry-after']).toBeDefined();

    // Another IP is unaffected
    const otherIp = await request(server)
      .post('/api/v1/auth/request-otp')
      .set('X-Forwarded-For', '203.0.113.99')
      .send({ email: 'sv05@ptithcm.edu.vn' });
    expect(otherIp.status).toBe(200);
  });

  it('blocks POST /api/v1/auth/login after 10 requests per 5 minutes per IP with 429 ErrorEnvelope', async () => {
    const server = app.getHttpServer();
    for (let i = 1; i <= 10; i++) {
      const res = await request(server)
        .post('/api/v1/auth/login')
        .set('X-Forwarded-For', '198.51.100.5')
        .send({ email: 'sv01@ptithcm.edu.vn', password: 'WrongPassword1!' });
      expect(res.status).toBe(401);
    }

    const blocked = await request(server)
      .post('/api/v1/auth/login')
      .set('X-Forwarded-For', '198.51.100.5')
      .send({ email: 'sv01@ptithcm.edu.vn', password: 'WrongPassword1!' });

    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
    expect(Object.keys(blocked.body).sort()).toEqual(['error']);
  });
});

