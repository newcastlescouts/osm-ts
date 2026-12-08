import { sleep } from './retry.js';

export interface RateLimitState {
  /** Requests per hour for this user, from `X-RateLimit-Limit`. */
  limit?: number;
  /** Requests left in the current window, from `X-RateLimit-Remaining`. */
  remaining?: number;
  /** When the window resets (epoch ms), from `X-RateLimit-Reset` (seconds from now). */
  resetAt?: number;
  /** When these values were read (epoch ms). */
  updatedAt: number;
}

export interface RateLimiterOptions {
  /**
   * Keep this many requests of the hourly quota unused. The limiter counts
   * requests in flight, so concurrent calls cannot overshoot. Defaults to 0.
   */
  reserve?: number;
  /** Requests in flight at once. Defaults to 2. */
  maxConcurrent?: number;
  /** Minimum gap between request starts. Defaults to 0. */
  minIntervalMs?: number;
  /**
   * The longest the limiter will hold a request (quota exhausted or after a
   * 429) before throwing instead. Defaults to 60,000 ms.
   */
  maxWaitMs?: number;
  now?: () => number;
}

/** Why a request could not be scheduled in time. */
export class RateLimitWaitTooLong extends Error {
  constructor(
    readonly waitMs: number | undefined,
    readonly cause429: boolean,
  ) {
    super('Rate-limit wait exceeds maxWaitMs');
  }
}

/**
 * Per-user request scheduling: stays inside the quota OSM reports, honours
 * a 429's `Retry-After` for every later request (not just the one that got
 * it), limits concurrency and spaces requests out.
 */
export class RateLimiter {
  private readonly reserve: number;
  private readonly maxConcurrent: number;
  private readonly minIntervalMs: number;
  private readonly maxWaitMs: number;
  private readonly now: () => number;

  private stateValue: RateLimitState | undefined;
  private pausedUntil = 0;
  private lastStart = -Infinity;
  private inFlight = 0;
  private waiters: (() => void)[] = [];

  constructor(options: RateLimiterOptions = {}) {
    this.reserve = options.reserve ?? 0;
    this.maxConcurrent = options.maxConcurrent ?? 2;
    this.minIntervalMs = options.minIntervalMs ?? 0;
    this.maxWaitMs = options.maxWaitMs ?? 60_000;
    this.now = options.now ?? Date.now;
    if (this.maxConcurrent < 1) throw new RangeError('maxConcurrent must be at least 1');
  }

  get state(): Readonly<RateLimitState> | undefined {
    return this.stateValue;
  }

  /** The epoch ms until which requests are paused after a 429, or 0. */
  get pausedUntilMs(): number {
    return this.pausedUntil;
  }

  /** Wait for a slot. Returns a function to call when the response arrives. */
  async acquire(signal?: AbortSignal): Promise<() => void> {
    for (;;) {
      const now = this.now();
      const quota = this.quotaBlockedUntil(now);
      if (quota === Infinity) throw new RateLimitWaitTooLong(undefined, false);
      const until = Math.max(this.pausedUntil, quota, this.lastStart + this.minIntervalMs);
      if (until > now) {
        const wait = until - now;
        if (wait > this.maxWaitMs) throw new RateLimitWaitTooLong(wait, this.pausedUntil >= until);
        await sleep(wait, signal);
        continue;
      }
      if (this.inFlight >= this.maxConcurrent) {
        await new Promise<void>((resolve, reject) => {
          const onAbort = () => {
            this.waiters = this.waiters.filter((w) => w !== wake);
            reject(signal?.reason);
          };
          const wake = () => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
          };
          if (signal?.aborted) return reject(signal.reason);
          signal?.addEventListener('abort', onAbort, { once: true });
          this.waiters.push(wake);
        });
        continue;
      }
      this.inFlight++;
      this.lastStart = now;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        this.inFlight--;
        this.waiters.shift()?.();
      };
    }
  }

  /** Read rate-limit headers. Returns the new state if any were present. */
  update(headers: Headers): RateLimitState | undefined {
    const limit = num(headers, 'X-RateLimit-Limit') ?? num(headers, 'RateLimit-Limit');
    const remaining = num(headers, 'X-RateLimit-Remaining') ?? num(headers, 'RateLimit-Remaining');
    const reset = num(headers, 'X-RateLimit-Reset') ?? num(headers, 'RateLimit-Reset');
    if (limit === undefined && remaining === undefined && reset === undefined) return undefined;
    const now = this.now();
    this.stateValue = {
      limit,
      remaining,
      resetAt: reset !== undefined ? now + reset * 1000 : undefined,
      updatedAt: now,
    };
    return this.stateValue;
  }

  /** Pause every request for `seconds` (after a 429). */
  pause(seconds: number): void {
    this.pausedUntil = Math.max(this.pausedUntil, this.now() + seconds * 1000);
  }

  /** 0 if the quota allows a request now, the reset time if not, or Infinity if unknown. */
  private quotaBlockedUntil(now: number): number {
    const s = this.stateValue;
    if (s?.remaining === undefined) return 0;
    if (s.resetAt !== undefined && s.resetAt <= now) {
      this.stateValue = { ...s, remaining: undefined };
      return 0;
    }
    if (s.remaining - this.inFlight > this.reserve) return 0;
    return s.resetAt ?? Infinity;
  }
}

function num(headers: Headers, name: string): number | undefined {
  const v = headers.get(name);
  if (v === null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
