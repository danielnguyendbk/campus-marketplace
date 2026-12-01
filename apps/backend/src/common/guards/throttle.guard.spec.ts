import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RateLimitOptions } from '../decorators/rate-limit.decorator';
import { ThrottleGuard } from './throttle.guard';

describe('ThrottleGuard', () => {
  let reflector: Reflector;
  let guard: ThrottleGuard;

  const createContext = (ip: string): { context: ExecutionContext; setHeader: jest.Mock } => {
    const setHeader = jest.fn();
    const request = { ip, socket: { remoteAddress: ip } };
    const response = { setHeader };
    class TestController {}
    const handler = () => undefined;

    const context = {
      getHandler: () => handler,
      getClass: () => TestController,
      switchToHttp: () => ({
        getRequest: () => request,
        getResponse: () => response,
      }),
    } as unknown as ExecutionContext;

    return { context, setHeader };
  };

  beforeEach(() => {
    reflector = new Reflector();
    guard = new ThrottleGuard(reflector);
  });

  it('allows requests when no @RateLimit metadata is present', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(undefined);
    const { context } = createContext('10.0.0.1');
    expect(guard.canActivate(context)).toBe(true);
  });

  it('enforces limit per IP and throws 429 on excess', () => {
    const options: RateLimitOptions = {
      limit: 3,
      windowSeconds: 600,
      code: 'OTP_RATE_LIMITED',
      message: 'Too many OTP requests',
      keyPrefix: 'otp',
    };
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(options);

    const ip1 = createContext('192.168.1.10');
    expect(guard.canActivate(ip1.context)).toBe(true);
    expect(guard.canActivate(ip1.context)).toBe(true);
    expect(guard.canActivate(ip1.context)).toBe(true);

    try {
      guard.canActivate(ip1.context);
      fail('Expected HttpException 429');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect((err as HttpException).getResponse()).toEqual({
        code: 'OTP_RATE_LIMITED',
        message: 'Too many OTP requests',
      });
      expect(ip1.setHeader).toHaveBeenCalledWith('Retry-After', expect.any(String));
    }

    // Separate IP is isolated
    const ip2 = createContext('192.168.1.11');
    expect(guard.canActivate(ip2.context)).toBe(true);
  });

  it('expires old window entries once windowSeconds has elapsed', () => {
    const options: RateLimitOptions = {
      limit: 2,
      windowSeconds: 10,
      keyPrefix: 'login',
    };
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(options);

    const nowSpy = jest.spyOn(Date, 'now');
    nowSpy.mockReturnValue(1_000_000);

    const { context } = createContext('::ffff:127.0.0.1');
    expect(guard.canActivate(context)).toBe(true);
    expect(guard.canActivate(context)).toBe(true);
    expect(() => guard.canActivate(context)).toThrow(HttpException);

    // Advance past 10s window
    nowSpy.mockReturnValue(1_011_000);
    expect(guard.canActivate(context)).toBe(true);
    nowSpy.mockRestore();
  });
});

