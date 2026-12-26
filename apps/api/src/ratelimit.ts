import { Redis } from 'ioredis';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export interface RateLimiter {
  check(key: string): Promise<RateLimitResult>;
  close(): Promise<void>;
}

/**
 * In-memory sliding-window rate limiter (default: 5 messages per 10 seconds).
 */
export class MemoryRateLimiter implements RateLimiter {
  private buckets = new Map<string, number[]>();

  constructor(
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {}

  async check(key: string): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const timestamps = (this.buckets.get(key) ?? []).filter((ts) => ts > cutoff);

    if (timestamps.length >= this.maxRequests) {
      const oldest = timestamps[0];
      const retryAfterMs = Math.max(200, oldest + this.windowMs - now);
      this.buckets.set(key, timestamps);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    timestamps.push(now);
    this.buckets.set(key, timestamps);
    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - timestamps.length),
      retryAfterSeconds: 0,
    };
  }

  async close(): Promise<void> {
    this.buckets.clear();
  }
}

/**
 * Redis sliding-window rate limiter for multi-instance consistency.
 */
export class RedisRateLimiter implements RateLimiter {
  private redis: Redis;

  constructor(
    redisUrl: string,
    private readonly maxRequests: number,
    private readonly windowMs: number,
  ) {
    this.redis = new Redis(redisUrl, { maxRetriesPerRequest: 2 });
  }

  async check(key: string): Promise<RateLimitResult> {
    const now = Date.now();
    const cutoff = now - this.windowMs;
    const member = `${now}-${Math.random().toString(36).slice(2, 8)}`;
    const redisKey = `rl:${key}`;

    const results = await this.redis
      .multi()
      .zremrangebyscore(redisKey, 0, cutoff)
      .zcard(redisKey)
      .exec();

    const currentCount = Number(results?.[1]?.[1] ?? 0);
    if (currentCount >= this.maxRequests) {
      const oldest = await this.redis.zrange(redisKey, 0, 0, 'WITHSCORES');
      const oldestTs = oldest.length >= 2 ? Number(oldest[1]) : now;
      const retryAfterMs = Math.max(200, oldestTs + this.windowMs - now);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }

    await this.redis
      .multi()
      .zadd(redisKey, now, member)
      .pexpire(redisKey, this.windowMs + 1000)
      .exec();

    return {
      allowed: true,
      remaining: Math.max(0, this.maxRequests - currentCount - 1),
      retryAfterSeconds: 0,
    };
  }

  async close(): Promise<void> {
    await this.redis.quit();
  }
}

export function createChatRateLimiter(redisUrl: string, maxRequests = 5, windowMs = 10_000): RateLimiter {
  return redisUrl
    ? new RedisRateLimiter(redisUrl, maxRequests, windowMs)
    : new MemoryRateLimiter(maxRequests, windowMs);
}
