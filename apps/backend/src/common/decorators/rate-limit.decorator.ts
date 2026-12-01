import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_METADATA_KEY = 'rate_limit_options';

export interface RateLimitOptions {
  /** Maximum number of requests allowed within `windowSeconds` per client IP. */
  limit: number;
  /** Time window size in seconds. */
  windowSeconds: number;
  /** Error code returned inside `ErrorEnvelope.error.code` on HTTP 429. */
  code?: string;
  /** Public Vietnamese/safe error message returned on HTTP 429. */
  message?: string;
  /** Optional bucket prefix to isolate counters across endpoints. */
  keyPrefix?: string;
}

export const RateLimit = (options: RateLimitOptions) =>
  SetMetadata(RATE_LIMIT_METADATA_KEY, options);

