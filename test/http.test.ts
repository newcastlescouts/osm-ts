import { describe, expect, it, vi } from 'vitest';
import {
  OsmApiError,
  OsmAuthError,
  OsmHttp,
  OsmHttpError,
  OsmNotFoundError,
  OsmParseError,
  encodeForm,
  type OsmEvent,
  type OsmHttpOptions,
} from '../src/index.js';
import { mockFetch } from './helpers.js';

const fast = { retry: { baseDelayMs: 1, maxDelayMs: 5 } };
const make = (m: ReturnType<typeof mockFetch>, extra: Partial<OsmHttpOptions> = {}) =>
  new OsmHttp({ accessToken: 'tok', fetch: m.fetch, onEvent: () => {}, ...fast, ...extra });

describe('encodeForm', () => {
  it('encodes PHP-style arrays and objects and skips nullish values', () => {
    const p = encodeForm({ a: 1, b: true, c: null, d: undefined, ids: [5, 6], data: { email1: 'x@y', n: 2 } });
    expect(p.toString()).toBe('a=1&b=true&ids%5B0%5D=5&ids%5B1%5D=6&data%5Bemail1%5D=x%40y&data%5Bn%5D=2');
  });

  it('rejects non-finite numbers', () => {
    expect(() => encodeForm({ a: Number.NaN })).toThrow(TypeError);
  });
});

describe('OsmHttp requests', () => {
  it('sends bearer auth and form-encoded POST bodies, never JSON', async () => {
    const m = mockFetch({ body: { ok: true } });
    await make(m).post('/ext/x/', { action: 'update' }, { scoutid: 1, data: { a: 'b' } });
    const call = m.calls[0]!;
    expect(call.url.toString()).toBe('https://www.onlinescoutmanager.co.uk/ext/x/?action=update');
    expect(call.headers.authorization).toBe('Bearer tok');
    expect(call.headers['content-type']).toBe('application/x-www-form-urlencoded');
    expect(call.body?.get('data[a]')).toBe('b');
  });

  it('strips a JavaScript variable prefix from legacy responses', async () => {
    const m = mockFetch({ body: 'var data_holder = {"a":1};' });
    expect(await make(m).get('/x')).toEqual({ a: 1 });
  });

  it.each([
    [{ status: false, error: 'nope' }, 'nope'],
    [{ ok: false }, 'OSM reported failure without a message'],
    [{ error: 'Invalid section' }, 'Invalid section'],
    [false, 'OSM returned false'],
  ])('turns failure body %j into OsmApiError', async (body, message) => {
    const err: any = await make(mockFetch({ body })).get('/x').catch((e: any) => e);
    expect(err).toBeInstanceOf(OsmApiError);
    expect(err.apiError).toBe(message);
  });

  it('accepts successful envelopes and bare true', async () => {
    const m = mockFetch({ body: { status: true, error: null, data: [1], meta: [] } }, { body: true });
    const http = make(m);
    expect(await http.get('/a')).toEqual({ status: true, error: null, data: [1], meta: [] });
    expect(await http.get('/b')).toBe(true);
  });

  it('throws OsmParseError for a body that is not JSON', async () => {
    await expect(make(mockFetch({ body: '<html>oops' })).get('/x')).rejects.toBeInstanceOf(OsmParseError);
  });

  it('maps statuses to error classes', async () => {
    await expect(make(mockFetch({ status: 404 })).get('/x')).rejects.toBeInstanceOf(OsmNotFoundError);
    await expect(make(mockFetch({ status: 403 })).get('/x')).rejects.toBeInstanceOf(OsmAuthError);
    const err: any = await make(mockFetch({ status: 400, body: 'bad' })).get('/x').catch((e: any) => e);
    expect(err).toBeInstanceOf(OsmHttpError);
    expect(err.status).toBe(400);
    expect(err.body).toBe('bad');
  });

  it('returns binary bodies with their content type', async () => {
    const m = mockFetch({ body: 'PNGDATA', headers: { 'Content-Type': 'image/png' } });
    const res = await make(m).binary('/ext/x/uploads/index.php', { action: 'preview', s: 'sig' });
    expect(res.contentType).toBe('image/png');
    expect(new TextDecoder().decode(res.data)).toBe('PNGDATA');
  });
});

describe('tokens', () => {
  it('refreshes once after a 401 when using a provider, without using a retry', async () => {
    const m = mockFetch({ status: 401 }, { body: { ok: true } });
    const provider = vi.fn(({ forceRefresh }: { forceRefresh: boolean }) => (forceRefresh ? 'new' : 'old'));
    await make(m, { accessToken: provider, retry: { maxRetries: 0 } }).get('/a');
    expect(m.calls.map((c) => c.headers.authorization)).toEqual(['Bearer old', 'Bearer new']);
  });

  it('does not retry a 401 with a static token', async () => {
    const m = mockFetch({ status: 401, body: 'Unauthorized' });
    await expect(make(m).get('/a')).rejects.toBeInstanceOf(OsmAuthError);
    expect(m.calls).toHaveLength(1);
  });

  it('gives up if the refreshed token is also rejected', async () => {
    const m = mockFetch({ status: 401 });
    await expect(make(m, { accessToken: () => 't' }).get('/a')).rejects.toBeInstanceOf(OsmAuthError);
    expect(m.calls).toHaveLength(2);
  });
});

describe('headers', () => {
  it('reports each deprecated endpoint once', async () => {
    const events: OsmEvent[] = [];
    const m = mockFetch({ body: {}, headers: { 'X-Deprecated': '2027-01-01' } });
    const http = make(m, { onEvent: (e) => events.push(e) });
    await http.get('/a', { x: 1 });
    await http.get('/a', { x: 2 });
    expect(events.filter((e) => e.type === 'deprecated')).toEqual([
      { type: 'deprecated', method: 'GET', url: '/a?x=1', removalDate: '2027-01-01' },
    ]);
  });

  it('reads X-RateLimit-* and unprefixed RateLimit-* headers', async () => {
    const a = make(mockFetch({ body: {}, headers: { 'X-RateLimit-Limit': '1000', 'X-RateLimit-Remaining': '7' } }));
    await a.get('/a');
    expect(a.rateLimit).toMatchObject({ limit: 1000, remaining: 7 });
    const b = make(mockFetch({ body: {}, headers: { 'RateLimit-Remaining': '9' } }));
    await b.get('/a');
    expect(b.rateLimit?.remaining).toBe(9);
  });
});
