import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import {
  RATE_LIMIT_METADATA_KEY,
  RateLimitOptions,
} from '../decorators/rate-limit.decorator';

/**
 * In-memory sliding-window IP rate limiter guard configured via `@RateLimit(...)`.
 * Uses `req.ip` (respecting Express `trust proxy`) and returns HTTP 429 formatted
 * by `AllExceptionsFilter` as a standard OpenAPI `ErrorEnvelope`.
 */
@Injectable()
export class ThrottleGuard implements CanActivate {
  private readonly hits = new Map<string, number[]>();

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const options = this.reflector.getAllAndOverride<RateLimitOptions>(
      RATE_LIMIT_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );

    if (!options || options.limit <= 0 || options.windowSeconds <= 0) {
      return true;
    }

    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const ip = this.resolveClientIp(request);
    const prefix =
      options.keyPrefix ??
      `${context.getClass().name}:${context.getHandler().name}`;
    const bucketKey = `${prefix}:${ip}`;

    const now = Date.now();
    const windowMs = options.windowSeconds * 1000;
    const cutoff = now - windowMs;

    const existing = this.hits.get(bucketKey) ?? [];
    const activeHits = existing.filter((timestamp) => timestamp > cutoff);

    if (activeHits.length >= options.limit) {
      this.hits.set(bucketKey, activeHits);
      const oldest = activeHits[0];
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((oldest + windowMs - now) / 1000),
      );
      if (typeof response?.setHeader === 'function') {
        response.setHeader('Retry-After', String(retryAfterSeconds));
      }
      throw new HttpException(
        {
          code: options.code ?? 'TOO_MANY_REQUESTS',
          message:
            options.message ??
            'Bạn đã gửi quá nhiều yêu cầu. Vui lòng thử lại sau.',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    activeHits.push(now);
    this.hits.set(bucketKey, activeHits);

    if (this.hits.size > 5000) {
      this.pruneExpiredBuckets(now, windowMs);
    }

    return true;
  }

  /** Clears all rate-limit counters (intended for isolated test setup). */
  reset(): void {
    this.hits.clear();
  }

  private resolveClientIp(request: Request): string {
    const rawIp =
      request.ip ||
      request.socket?.remoteAddress ||
      'unknown';
    return rawIp.replace(/^::ffff:/, '');
  }

  private pruneExpiredBuckets(now: number, defaultWindowMs: number): void {
    const cutoff = now - defaultWindowMs;
    for (const [key, timestamps] of this.hits.entries()) {
      const remaining = timestamps.filter((ts) => ts > cutoff);
      if (remaining.length === 0) {
        this.hits.delete(key);
      } else {
        this.hits.set(key, remaining);
      }
    }
  }
}

