import type { Request, Response, NextFunction } from 'express';

interface RateBucket {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private buckets: Map<string, RateBucket> = new Map();
  private lastCleanup: number = Date.now();

  public checkAndRecord(
    key: string,
    maxRequests: number,
    windowMs: number
  ): { allowed: boolean; remaining: number; retryAfterSeconds: number } {
    const now = Date.now();
    this.cleanupIfNeeded(now, windowMs);

    const existing = this.buckets.get(key) || { timestamps: [] };
    const cutoff = now - windowMs;
    const recent = existing.timestamps.filter(ts => ts > cutoff);

    if (recent.length >= maxRequests) {
      const oldestInWindow = recent[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestInWindow + windowMs - now) / 1000));
      this.buckets.set(key, { timestamps: recent });
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds,
      };
    }

    recent.push(now);
    if (!this.buckets.has(key) && this.buckets.size >= 10_000) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey) this.buckets.delete(oldestKey);
    }
    this.buckets.set(key, { timestamps: recent });
    return {
      allowed: true,
      remaining: Math.max(0, maxRequests - recent.length),
      retryAfterSeconds: 0,
    };
  }

  private cleanupIfNeeded(now: number, windowMs: number): void {
    if (now - this.lastCleanup < 60_000) return;
    this.lastCleanup = now;
    const cutoff = now - Math.max(windowMs, 120_000);
    for (const [k, bucket] of this.buckets.entries()) {
      const filtered = bucket.timestamps.filter(ts => ts > cutoff);
      if (filtered.length === 0) {
        this.buckets.delete(k);
      } else {
        bucket.timestamps = filtered;
      }
    }
  }
}

export const rateLimiter = new SlidingWindowRateLimiter();

export function createRateLimitMiddleware(options: {
  scope: string;
  maxRequests: number;
  windowMs: number;
}) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const actor = req.authUser?.uid || req.authUser?.email || ip;
    const key = `${options.scope}:${actor}:${ip}`;

    const result = rateLimiter.checkAndRecord(key, options.maxRequests, options.windowMs);
    res.setHeader('X-RateLimit-Limit', String(options.maxRequests));
    res.setHeader('X-RateLimit-Remaining', String(result.remaining));

    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({
        success: false,
        error: `Too many requests. Please wait ${result.retryAfterSeconds}s before trying again.`,
        code: 'RATE_LIMITED',
        retryAfterSeconds: result.retryAfterSeconds,
      });
      return;
    }

    next();
  };
}
