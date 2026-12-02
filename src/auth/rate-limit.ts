import { MatrixError } from "../shared/errors";

interface Bucket {
  timestamps: number[];
}

const buckets = new Map<string, Bucket>();

export interface RateLimitPolicy {
  key: string;
  maxRequests: number;
  windowMs: number;
}

export function enforceRateLimit(policy: RateLimitPolicy): {
  remaining: number;
  resetMs: number;
} {
  const now = Date.now();
  const windowStart = now - policy.windowMs;
  const existing = buckets.get(policy.key) ?? { timestamps: [] };
  existing.timestamps = existing.timestamps.filter((t) => t > windowStart);

  if (existing.timestamps.length >= policy.maxRequests) {
    const oldest = existing.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + policy.windowMs - now) / 1000));
    throw new MatrixError({
      code: "RATE_LIMITED",
      message: `Rate limit exceeded. Please retry after ${retryAfterSeconds}s.`,
      retryable: true,
      retryAfterSeconds,
    });
  }

  existing.timestamps.push(now);
  buckets.set(policy.key, existing);

  return {
    remaining: Math.max(0, policy.maxRequests - existing.timestamps.length),
    resetMs: policy.windowMs,
  };
}

export function resetRateLimitsForTests() {
  buckets.clear();
}
