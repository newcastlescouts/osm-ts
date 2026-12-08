import { describe, expect, it } from 'vitest';
import {
  CircuitBreaker,
  OsmBlockedError,
  OsmCircuitOpenError,
  OsmClient,
  OsmGoneError,
  OsmGuard,
  OsmHttp,
  OsmHttpError,
  OsmNetworkError,
  OsmRateLimitError,
  OsmServerError,
  OsmValidationError,
  RateLimiter,
  backoffDelay,
  parseRetryAfter,
  type OsmEvent,
  type OsmHttpOptions,
} from '../src/index.js';
import { mockFetch } from './helpers.js';

const fast = { retry: { baseDelayMs: 1, maxDelayMs: 5 } };
const make = (m: ReturnType<typeof mockFetch>, extra: Partial<OsmHttpOptions> = {}) =>
  new OsmHttp({ accessToken: 'tok', fetch: m.fetch, onEvent: () => {}, ...fast, ...extra });

/** A controllable clock. */
function clock(start = 1_000_000) {
  let t = start;
  return { now: () => t, advance: (ms: number) => (t += ms) };
}

describe('CircuitBreaker', () => {
  it('opens after the threshold of failures within the window', () => {
    const c = clock();
    const b = new CircuitBreaker({ failureThreshold: 3, windowMs: 1000, cooldownMs: 500, now: c.now });
    for (let i = 0; i < 2; i++) b.settle(b.acquire() as { trial: boolean }, 'failure');
    expect(b.state).toBe('closed');
    b.settle(b.acquire() as { trial: boolean }, 'failure');
    expect(b.state).toBe('open');
    expect(b.acquire()).toEqual({ refusedUntil: c.now() + 500 });
  });

  it('forgets failures outside the window', () => {
    const c = clock();
    const b = new CircuitBreaker({ failureThreshold: 2, windowMs: 1000, now: c.now });
    b.settle(b.acquire() as { trial: boolean }, 'failure');
    c.advance(1001);
    b.settle(b.acquire() as { trial: boolean }, 'failure');
    expect(b.state).toBe('closed');
    expect(b.recentFailures).toBe(1);
  });

  it('ignores neutral outcomes and does not reset on success while closed', () => {
    const b = new CircuitBreaker({ failureThreshold: 2 });
    b.settle(b.acquire() as { trial: boolean }, 'failure');
    b.settle(b.acquire() as { trial: boolean }, 'neutral');
    b.settle(b.acquire() as { trial: boolean }, 'success');
    expect(b.recentFailures).toBe(1);
  });

  it('allows exactly one trial when half-open; success closes', () => {
    const c = clock();
    const transitions: string[] = [];
    const b = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 100, now: c.now });
    b.onTransition((t) => transitions.push(t.to));
    b.settle(b.acquire() as { trial: boolean }, 'failure');
    c.advance(100);
    expect(b.state).toBe('half-open');
    const trial = b.acquire();
    expect(trial).toEqual({ trial: true });
    expect('refusedUntil' in b.acquire()).toBe(true);
    b.settle(trial as { trial: boolean }, 'success');
    expect(b.state).toBe('closed');
    expect(transitions).toEqual(['open', 'half-open', 'closed']);
  });

  it('reopens with a doubled, capped cool-down when the trial fails', () => {
    const c = clock();
    const b = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 100, maxCooldownMs: 150, now: c.now });
    b.settle(b.acquire() as { trial: boolean }, 'failure');
    c.advance(100);
    b.settle(b.acquire() as { trial: boolean }, 'failure');
    expect(b.acquire()).toEqual({ refusedUntil: c.now() + 150 });
  });

  it('lets another trial through if the trial was neutral', () => {
    const c = clock();
    const b = new CircuitBreaker({ failureThreshold: 1, cooldownMs: 10, now: c.now });
    b.settle(b.acquire() as { trial: boolean }, 'failure');
    c.advance(10);
    b.settle(b.acquire() as { trial: boolean }, 'neutral');
    expect(b.acquire()).toEqual({ trial: true });
  });
});

describe('circuit breaker in the client', () => {
  it('opens on repeated 4xx and then refuses without touching the network', async () => {
    const events: OsmEvent[] = [];
    const m = mockFetch({ status: 400, body: 'bad' });
    const http = make(m, {
      guard: new OsmGuard({ circuitBreaker: { failureThreshold: 3 }, onEvent: (e) => events.push(e) }),
    });
    for (let i = 0; i < 3; i++) await expect(http.get('/x')).rejects.toBeInstanceOf(OsmHttpError);
    await expect(http.get('/x')).rejects.toBeInstanceOf(OsmCircuitOpenError);
    expect(m.calls).toHaveLength(3);
    expect(events.map((e) => e.type)).toContain('circuitOpen');
  });

  it('counts OSM error bodies as failures', async () => {
    const m = mockFetch({ body: { status: false, error: 'Invalid' } });
    const http = make(m, { guard: new OsmGuard({ circuitBreaker: { failureThreshold: 2 } }) });
    await expect(http.get('/x')).rejects.toThrow('Invalid');
    await expect(http.get('/x')).rejects.toThrow('Invalid');
    await expect(http.get('/x')).rejects.toBeInstanceOf(OsmCircuitOpenError);
  });

  it('does not count 429s or client-side validation errors', async () => {
    const guard = new OsmGuard({ circuitBreaker: { failureThreshold: 1 } });
    const m = mockFetch({ status: 429, headers: { 'Retry-After': '0' } });
    await expect(make(m, { guard, retry: { maxRetries: 0 } }).get('/x')).rejects.toBeInstanceOf(OsmRateLimitError);
    const osm = new OsmClient({ accessToken: 't', fetch: m.fetch, guard, onEvent: () => {} });
    await expect(osm.members.setPatrolPoints(1, 2, 1.5)).rejects.toThrow(OsmValidationError);
    expect(guard.breaker.state).toBe('closed');
  });

  it('is shared through a guard, so one bad client protects the others', async () => {
    const guard = new OsmGuard({ circuitBreaker: { failureThreshold: 1 } });
    const bad = make(mockFetch({ status: 422 }), { guard });
    const goodFetch = mockFetch({ body: {} });
    const good = make(goodFetch, { guard });
    await expect(bad.get('/x')).rejects.toBeInstanceOf(OsmHttpError);
    await expect(good.get('/y')).rejects.toBeInstanceOf(OsmCircuitOpenError);
    expect(goodFetch.calls).toHaveLength(0);
  });
});

describe('blocking', () => {
  it('latches X-Blocked for every client sharing the guard', async () => {
    const events: OsmEvent[] = [];
    const guard = new OsmGuard({ onEvent: (e) => events.push(e) });
    const m = mockFetch({ body: {}, headers: { 'X-Blocked': 'invalid data' } });
    const a = make(m, { guard });
    const otherFetch = mockFetch({ body: {} });
    const b = make(otherFetch, { guard });
    await expect(a.get('/a')).rejects.toBeInstanceOf(OsmBlockedError);
    await expect(a.get('/a')).rejects.toBeInstanceOf(OsmBlockedError);
    await expect(b.get('/b')).rejects.toBeInstanceOf(OsmBlockedError);
    expect(m.calls).toHaveLength(1);
    expect(otherFetch.calls).toHaveLength(0);
    expect(events).toEqual([{ type: 'blocked', reason: 'invalid data' }]);
    guard.clearBlocked();
    await b.get('/b');
    expect(otherFetch.calls).toHaveLength(1);
  });

  it('honours X-Blocked even on an error status, and can restore a stored block', async () => {
    const m = mockFetch({ status: 403, headers: { 'X-Blocked': '1' } });
    await expect(make(m).get('/a')).rejects.toBeInstanceOf(OsmBlockedError);
    const restored = make(m, { guard: new OsmGuard({ blocked: 'from database' }) });
    await expect(restored.get('/a')).rejects.toThrow('from database');
    expect(m.calls).toHaveLength(1);
  });
});

describe('410 Gone', () => {
  it('remembers gone endpoints by path and action', async () => {
    const m = mockFetch({ status: 410, body: 'Gone' }, { body: { ok: true } });
    const http = make(m);
    await expect(http.get('/ext/generic/startup/', { action: 'getData' })).rejects.toBeInstanceOf(OsmGoneError);
    await expect(http.get('/ext/generic/startup/', { action: 'getData' })).rejects.toBeInstanceOf(OsmGoneError);
    expect(m.calls).toHaveLength(1);
    expect(await http.get('/ext/generic/startup/', { action: 'getDataPayload' })).toEqual({ ok: true });
  });
});

describe('retries', () => {
  it('retries idempotent GETs after 5xx with backoff, then succeeds', async () => {
    const events: OsmEvent[] = [];
    const m = mockFetch({ status: 502 }, { status: 503 }, { body: { ok: true } });
    expect(await make(m, { onEvent: (e) => events.push(e) }).get('/a')).toEqual({ ok: true });
    expect(m.calls).toHaveLength(3);
    expect(events.filter((e) => e.type === 'retry').map((e) => (e as { reason: string }).reason)).toEqual([
      'HTTP 502',
      'HTTP 503',
    ]);
  });

  it('gives up after maxRetries with OsmServerError and counts one failure', async () => {
    const guard = new OsmGuard();
    const m = mockFetch({ status: 500 });
    await expect(make(m, { guard }).get('/a')).rejects.toBeInstanceOf(OsmServerError);
    expect(m.calls).toHaveLength(3);
    expect(guard.breaker.recentFailures).toBe(1);
  });

  it('never retries a POST after a 5xx (it may have been processed)', async () => {
    const m = mockFetch({ status: 500 });
    await expect(make(m).post('/a', undefined, { x: 1 })).rejects.toBeInstanceOf(OsmServerError);
    expect(m.calls).toHaveLength(1);
  });

  it('retries a POST marked idempotent', async () => {
    const m = mockFetch({ status: 500 }, { body: { ok: true } });
    await make(m).request({ method: 'POST', path: '/a', idempotent: true });
    expect(m.calls).toHaveLength(2);
  });

  it('retries network errors for GET and wraps the final one', async () => {
    let n = 0;
    const flaky: typeof fetch = async () => {
      n++;
      if (n < 3) throw new TypeError('fetch failed');
      return new Response('{"ok":true}');
    };
    expect(await make({ fetch: flaky, calls: [] }).get('/a')).toEqual({ ok: true });

    const dead: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    const err: any = await make({ fetch: dead, calls: [] }).get('/a').catch((e: any) => e);
    expect(err).toBeInstanceOf(OsmNetworkError);
    expect(err.cause).toBeInstanceOf(TypeError);
  });

  it('does not retry when the caller aborts', async () => {
    const controller = new AbortController();
    let calls = 0;
    const f: typeof fetch = async () => {
      calls++;
      controller.abort(new Error('stop'));
      throw new Error('aborted');
    };
    await expect(make({ fetch: f, calls: [] }).get('/a', undefined, controller.signal)).rejects.toThrow();
    expect(calls).toBe(1);
  });

  it('retries 429 even for POST, since OSM did not process it', async () => {
    const events: OsmEvent[] = [];
    const m = mockFetch({ status: 429, headers: { 'Retry-After': '0' } }, { body: { ok: true } });
    await make(m, { onEvent: (e) => events.push(e) }).post('/a', undefined, { x: 1 });
    expect(m.calls).toHaveLength(2);
    expect(events.map((e) => e.type)).toEqual(['rateLimited', 'retry']);
  });

  it('throws OsmRateLimitError when Retry-After is longer than maxWaitMs', async () => {
    const m = mockFetch({ status: 429, headers: { 'Retry-After': '3600' } });
    const http = make(m);
    const err: any = await http.get('/a').catch((e: any) => e);
    expect(err).toBeInstanceOf(OsmRateLimitError);
    expect(m.calls).toHaveLength(1);
    // The pause applies to every later request from this client, without contacting OSM.
    await expect(http.get('/b')).rejects.toBeInstanceOf(OsmRateLimitError);
    expect(m.calls).toHaveLength(1);
  });

  it('computes bounded full-jitter backoff and parses Retry-After', () => {
    const opts = { maxRetries: 3, baseDelayMs: 100, maxDelayMs: 1000 };
    expect(backoffDelay(0, opts, () => 1)).toBe(100);
    expect(backoffDelay(3, opts, () => 1)).toBe(800);
    expect(backoffDelay(10, opts, () => 1)).toBe(1000);
    expect(backoffDelay(10, opts, () => 0)).toBe(0);
    expect(parseRetryAfter('12')).toBe(12);
    expect(parseRetryAfter(new Date(Date.now() + 5000).toUTCString())).toBeGreaterThanOrEqual(4);
    expect(parseRetryAfter('soon')).toBeUndefined();
  });
});

describe('RateLimiter', () => {
  it('refuses when the quota is exhausted and the reset is too far away', async () => {
    const m = mockFetch({
      body: {},
      headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '1800' },
    });
    const http = make(m);
    await http.get('/a');
    const err: any = await http.get('/b').catch((e: any) => e);
    expect(err).toBeInstanceOf(OsmRateLimitError);
    expect(err.preemptive).toBe(true);
    expect(err.retryAfterSeconds).toBeGreaterThan(1700);
    expect(m.calls).toHaveLength(1);
  });

  it('waits for a short reset instead of failing', async () => {
    const m = mockFetch(
      { body: {}, headers: { 'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '0.05' } },
      { body: { ok: true } },
    );
    const http = make(m);
    await http.get('/a');
    expect(await http.get('/b')).toEqual({ ok: true });
  });

  it('keeps the reserve, counting requests in flight', async () => {
    const limiter = new RateLimiter({ reserve: 1, maxConcurrent: 5 });
    limiter.update(new Headers({ 'X-RateLimit-Remaining': '3', 'X-RateLimit-Reset': '3600' }));
    const r1 = await limiter.acquire();
    await limiter.acquire();
    await expect(limiter.acquire()).rejects.toThrow('maxWaitMs');
    r1();
    await limiter.acquire();
  });

  it('limits concurrency and releases waiters in order', async () => {
    const limiter = new RateLimiter({ maxConcurrent: 1 });
    const order: number[] = [];
    const release = await limiter.acquire();
    const second = limiter.acquire().then((r) => {
      order.push(2);
      return r;
    });
    await Promise.resolve();
    order.push(1);
    release();
    (await second)();
    expect(order).toEqual([1, 2]);
  });

  it('spaces request starts by minIntervalMs', async () => {
    const limiter = new RateLimiter({ minIntervalMs: 40, maxConcurrent: 5 });
    const start = Date.now();
    await limiter.acquire();
    await limiter.acquire();
    expect(Date.now() - start).toBeGreaterThanOrEqual(35);
  });

  it('cancels a wait when the signal aborts', async () => {
    const limiter = new RateLimiter({ maxConcurrent: 1 });
    await limiter.acquire();
    const controller = new AbortController();
    const waiting = limiter.acquire(controller.signal);
    controller.abort(new Error('cancelled'));
    await expect(waiting).rejects.toThrow('cancelled');
  });
});

describe('token failures', () => {
  it('surfaces token provider errors unchanged, without retrying or counting them', async () => {
    const guard = new OsmGuard({ circuitBreaker: { failureThreshold: 1 } });
    const m = mockFetch({ body: {} });
    const boom = new Error('refresh refused');
    const http = make(m, { guard, accessToken: () => Promise.reject(boom) });
    await expect(http.get('/a')).rejects.toBe(boom);
    expect(m.calls).toHaveLength(0);
    expect(guard.breaker.state).toBe('closed');
  });
});
