import {
  OsmApiError,
  OsmAuthError,
  OsmBlockedError,
  OsmCircuitOpenError,
  OsmGoneError,
  OsmHttpError,
  OsmNetworkError,
  OsmNotFoundError,
  OsmParseError,
  OsmRateLimitError,
  OsmServerError,
  type OsmRequestInfo,
} from './errors.js';
import { warnOnImportantEvents, type OsmEvent, type OsmEventListener } from './events.js';
import { encodeForm, type FormFields } from './form.js';
import type { Outcome } from './resilience/circuit-breaker.js';
import { OsmGuard } from './resilience/guard.js';
import {
  RateLimiter,
  RateLimitWaitTooLong,
  type RateLimiterOptions,
  type RateLimitState,
} from './resilience/rate-limiter.js';
import { backoffDelay, parseRetryAfter, resolveRetry, sleep, type RetryOptions } from './resilience/retry.js';

export const DEFAULT_BASE_URL = 'https://www.onlinescoutmanager.co.uk';

/**
 * Supplies the bearer token. Called before every request; return a cached
 * token unless `forceRefresh` is set (which happens once after a 401).
 */
export type AccessTokenProvider = (options: { forceRefresh: boolean }) => string | Promise<string>;

export interface OsmHttpOptions {
  /** A bearer token, or a function that returns one (see `OsmTokenManager`). */
  accessToken: string | AccessTokenProvider;
  /** Defaults to `https://www.onlinescoutmanager.co.uk`. */
  baseUrl?: string;
  /** Custom fetch, e.g. for tests or proxies. Defaults to the global `fetch`. */
  fetch?: typeof fetch;
  /** Per-attempt timeout. Defaults to 30,000 ms. */
  timeoutMs?: number;
  /** Extra headers, e.g. a `User-Agent` naming your application. */
  headers?: Record<string, string>;
  /** Retries for 429s, 5xx and network errors (5xx and network only for idempotent requests). */
  retry?: RetryOptions;
  /** Quota, concurrency and spacing. One limiter per client, i.e. per OSM user. */
  rateLimit?: RateLimiterOptions;
  /**
   * Application-wide protection (circuit breaker, block latch, gone
   * endpoints). Share one between all clients in a process. Defaults to a
   * new guard for this client.
   */
  guard?: OsmGuard;
  /**
   * Receives this client's events. If no `guard` is passed, also receives
   * the guard's events. Defaults to warning about deprecations, blocks,
   * gone endpoints and an opening circuit.
   */
  onEvent?: OsmEventListener;
}

export type ResponseType = 'json' | 'binary';

export interface RequestOptions {
  method: 'GET' | 'POST';
  /** Path beginning with `/`. Path segments must already be encoded. */
  path: string;
  query?: FormFields;
  /** Sent as `application/x-www-form-urlencoded`. */
  form?: FormFields;
  signal?: AbortSignal;
  /**
   * Safe to repeat after a 5xx or network error. Defaults to true for GET and
   * false for POST; set it for read-only POSTs.
   */
  idempotent?: boolean;
  /** `binary` returns `{ data: ArrayBuffer, contentType }`. Defaults to `json`. */
  responseType?: ResponseType;
}

export interface BinaryResponse {
  data: ArrayBuffer;
  contentType: string | null;
}

const JS_PREFIX = /^\s*var\s+[A-Za-z_$][\w$]*\s*=\s*/;

/**
 * The OSM transport. Every request passes, in order:
 *
 * 1. the block latch (`X-Blocked` seen: refuse everything),
 * 2. the gone list (endpoint returned 410: refuse),
 * 3. the circuit breaker (too many recent failures: refuse),
 * 4. the rate limiter (wait for quota, any 429 pause, a concurrency slot).
 *
 * Responses are then classified. 429s pause the client and are retried. 5xx
 * and network errors are retried with backoff when the request is
 * idempotent. 4xx responses, OSM error bodies and unparseable bodies count
 * as failures toward the circuit breaker.
 */
export class OsmHttp {
  readonly baseUrl: string;
  readonly guard: OsmGuard;
  readonly limiter: RateLimiter;
  private readonly fetchImpl: typeof fetch;
  private readonly tokenProvider: AccessTokenProvider;
  private readonly canRefresh: boolean;
  private readonly timeoutMs: number;
  private readonly extraHeaders: Record<string, string>;
  private readonly retry: ReturnType<typeof resolveRetry>;
  private readonly emit: OsmEventListener;
  private readonly deprecationsSeen = new Set<string>();

  constructor(options: OsmHttpOptions) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    const f = options.fetch ?? globalThis.fetch;
    if (!f) throw new Error('No fetch implementation available; pass options.fetch');
    this.fetchImpl = f.bind(globalThis);
    const token = options.accessToken;
    this.tokenProvider = typeof token === 'function' ? token : () => token;
    this.canRefresh = typeof token === 'function';
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.extraHeaders = options.headers ?? {};
    this.retry = resolveRetry(options.retry);
    this.limiter = new RateLimiter(options.rateLimit);
    const listener = options.onEvent ?? warnOnImportantEvents;
    this.emit = (e) => {
      try {
        listener(e);
      } catch {
        // A listener must not break request handling.
      }
    };
    this.guard = options.guard ?? new OsmGuard({ onEvent: listener });
  }

  /** The most recent rate-limit headers for this client's user. */
  get rateLimit(): Readonly<RateLimitState> | undefined {
    return this.limiter.state;
  }

  get<T = unknown>(path: string, query?: FormFields, signal?: AbortSignal): Promise<T> {
    return this.request<T>({ method: 'GET', path, query, signal });
  }

  post<T = unknown>(path: string, query?: FormFields, form?: FormFields, signal?: AbortSignal): Promise<T> {
    return this.request<T>({ method: 'POST', path, query, form, signal });
  }

  async request<T = unknown>(options: RequestOptions): Promise<T> {
    const query = encodeForm(options.query).toString();
    const pathAndQuery = options.path + (query ? `?${query}` : '');
    const ctx: AttemptContext = {
      options,
      pathAndQuery,
      info: { method: options.method, url: pathAndQuery },
      endpoint: endpointKey(options),
      idempotent: options.idempotent ?? options.method === 'GET',
      refreshed: false,
      attempt: 0,
    };

    for (;;) {
      const blocked = this.guard.blocked;
      if (blocked !== undefined) throw new OsmBlockedError(ctx.info, blocked);
      if (this.guard.isGone(ctx.endpoint)) {
        throw new OsmGoneError(410, ctx.info, 'Endpoint previously returned 410 Gone');
      }
      const ticket = this.guard.breaker.acquire();
      if ('refusedUntil' in ticket) throw new OsmCircuitOpenError(ctx.info, ticket.refusedUntil);

      const outcome: { value: Outcome } = { value: 'neutral' };
      let result: AttemptResult;
      try {
        result = await this.attempt(ctx, outcome);
      } finally {
        this.guard.breaker.settle(ticket, outcome.value);
      }

      if (result.kind === 'done') return result.value as T;
      if (result.kind === 'refresh') {
        ctx.refreshed = true; // a token refresh does not use up a retry
        continue;
      }
      const delayMs = result.delayMs ?? backoffDelay(ctx.attempt, this.retry);
      ctx.attempt++;
      this.emit({ type: 'retry', method: ctx.info.method, url: ctx.info.url, attempt: ctx.attempt, delayMs, reason: result.reason });
      if (delayMs > 0) await sleep(delayMs, options.signal);
    }
  }

  /** Fetch a binary resource such as a file preview. Same protections as `request`. */
  binary(path: string, query?: FormFields, signal?: AbortSignal): Promise<BinaryResponse> {
    return this.request<BinaryResponse>({ method: 'GET', path, query, signal, responseType: 'binary' });
  }

  /**
   * One attempt. Returns what to do next, or throws a terminal error. Sets
   * `outcome` for the circuit breaker: only failures that suggest the
   * request itself was wrong (or OSM is down) count.
   */
  private async attempt(ctx: AttemptContext, outcome: { value: Outcome }): Promise<AttemptResult> {
    const { info, options } = ctx;
    const canRetry = ctx.attempt < this.retry.maxRetries;

    // Token errors (e.g. a refused refresh) propagate as they are, not as network errors.
    const token = await this.tokenProvider({ forceRefresh: ctx.refreshed });
    const release = await this.acquireSlot(info, options.signal);
    let response: Response;
    try {
      response = await this.send(options, ctx.pathAndQuery, token);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      if (ctx.idempotent && canRetry) return { kind: 'retry', reason: describeNetworkError(error) };
      outcome.value = 'failure';
      throw new OsmNetworkError(info, error);
    } finally {
      release();
    }

    this.readHeaders(response, info);
    const { status } = response;

    if (status === 429) {
      const seconds = parseRetryAfter(response.headers.get('Retry-After')) ?? 60;
      this.limiter.pause(seconds);
      this.emit({ type: 'rateLimited', method: info.method, url: info.url, retryAfterSeconds: seconds });
      await discard(response);
      // Not processed by OSM, so safe to retry even for POST. The limiter waits out the pause.
      if (canRetry) return { kind: 'retry', reason: 'HTTP 429', delayMs: 0 };
      throw new OsmRateLimitError(info, seconds, false);
    }

    if (status === 401 && this.canRefresh && !ctx.refreshed) {
      await discard(response);
      return { kind: 'refresh' };
    }

    if (status >= 500) {
      const text = await response.text();
      const retryAfter = parseRetryAfter(response.headers.get('Retry-After'));
      const delayMs = retryAfter === undefined ? undefined : retryAfter * 1000;
      if (ctx.idempotent && canRetry && (delayMs === undefined || delayMs <= this.retry.maxDelayMs)) {
        return { kind: 'retry', reason: `HTTP ${status}`, delayMs };
      }
      outcome.value = 'failure';
      throw new OsmServerError(status, info, truncate(text));
    }

    if (status >= 400) {
      const text = await response.text();
      outcome.value = 'failure';
      if (status === 410) this.guard.markGone(ctx.endpoint);
      throw httpError(status, info, truncate(text));
    }

    if (options.responseType === 'binary') {
      const value: BinaryResponse = { data: await response.arrayBuffer(), contentType: response.headers.get('Content-Type') };
      outcome.value = 'success';
      return { kind: 'done', value };
    }

    const text = await response.text();
    let body: unknown;
    try {
      body = parseBody(text, info);
    } catch (e) {
      outcome.value = 'failure';
      throw e;
    }
    const failure = envelopeFailure(body);
    if (failure !== undefined) {
      outcome.value = 'failure';
      throw new OsmApiError(info, failure, body);
    }
    outcome.value = 'success';
    return { kind: 'done', value: body };
  }

  private async acquireSlot(info: OsmRequestInfo, signal?: AbortSignal): Promise<() => void> {
    try {
      return await this.limiter.acquire(signal);
    } catch (e) {
      if (e instanceof RateLimitWaitTooLong) {
        throw new OsmRateLimitError(info, e.waitMs === undefined ? undefined : Math.ceil(e.waitMs / 1000), !e.cause429);
      }
      throw e;
    }
  }

  private send(options: RequestOptions, pathAndQuery: string, token: string): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: options.responseType === 'binary' ? '*/*' : 'application/json',
      ...this.extraHeaders,
      Authorization: `Bearer ${token}`,
    };
    let body: string | undefined;
    if (options.method === 'POST') {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = encodeForm(options.form).toString();
    }
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    return this.fetchImpl(this.baseUrl + pathAndQuery, { method: options.method, headers, body, signal });
  }

  private readHeaders(response: Response, info: OsmRequestInfo): void {
    const h = response.headers;
    const blocked = h.get('X-Blocked');
    if (blocked !== null) {
      const reason = blocked || 'unspecified';
      this.guard.block(reason);
      void discard(response);
      throw new OsmBlockedError(info, reason);
    }
    const deprecated = h.get('X-Deprecated');
    if (deprecated !== null) {
      const key = `${info.method} ${info.url.split('?')[0]}`;
      if (!this.deprecationsSeen.has(key)) {
        this.deprecationsSeen.add(key);
        this.emit({ type: 'deprecated', method: info.method, url: info.url, removalDate: deprecated });
      }
    }
    const state = this.limiter.update(h);
    if (state) this.emit({ type: 'rateLimit', state } satisfies OsmEvent);
  }
}

/** Identifies an endpoint for the gone list: method, path and `action`. */
function endpointKey(options: RequestOptions): string {
  const action = options.query?.action;
  return `${options.method} ${options.path}${typeof action === 'string' ? `?action=${action}` : ''}`;
}

function httpError(status: number, info: OsmRequestInfo, body: string): OsmHttpError {
  if (status === 401 || status === 403) return new OsmAuthError(status, info, body);
  if (status === 404) return new OsmNotFoundError(status, info, body);
  if (status === 410) return new OsmGoneError(status, info, body);
  return new OsmHttpError(status, info, body);
}

/**
 * Parse a response body. OSM returns JSON, but some legacy endpoints wrap it
 * as JavaScript (`var data_holder = {...};`), so that prefix is stripped.
 */
export function parseBody(text: string, info: OsmRequestInfo): unknown {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const json = JS_PREFIX.test(trimmed) ? trimmed.replace(JS_PREFIX, '').replace(/;\s*$/, '') : trimmed;
  try {
    return JSON.parse(json);
  } catch (e) {

    throw new OsmParseError(info, truncate(text), e);
  }
}

/** A message if the body is one of OSM's failure shapes, otherwise undefined. */
export function envelopeFailure(body: unknown): string | undefined {
  if (body === false) return 'OSM returned false';
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return undefined;
  const b = body as Record<string, unknown>;
  const error = typeof b.error === 'string' && b.error !== '' ? b.error : undefined;
  if (b.status === false || b.ok === false || b.result === false) {
    return error ?? (typeof b.message === 'string' ? b.message : 'OSM reported failure without a message');
  }
  if (error !== undefined && b.status !== true && b.ok !== true) return error;
  return undefined;
}

function describeNetworkError(error: unknown): string {
  if (error instanceof Error) return error.name === 'TimeoutError' ? 'timeout' : `network error (${error.name})`;
  return 'network error';
}

async function discard(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Ignore: the body is not needed.
  }
}

function truncate(s: string): string {
  return s.length > 2000 ? `${s.slice(0, 2000)}…` : s;
}

interface AttemptContext {
  options: RequestOptions;
  pathAndQuery: string;
  info: OsmRequestInfo;
  endpoint: string;
  idempotent: boolean;
  refreshed: boolean;
  attempt: number;
}

type AttemptResult =
  | { kind: 'done'; value: unknown }
  | { kind: 'retry'; reason: string; delayMs?: number }
  | { kind: 'refresh' };
