import { describe, expect, it } from 'vitest';
import { OsmClient, OsmValidationError, currentTerm, parseFlexiColumns, type Term } from '../src/index.js';
import { mockFetch } from './helpers.js';

const client = (m: ReturnType<typeof mockFetch>) => new OsmClient({ accessToken: 't', fetch: m.fetch, onEvent: () => {} });
const q = (u: URL) => Object.fromEntries(u.searchParams);

describe('members', () => {
  it('lists members and unwraps items', async () => {
    const m = mockFetch({ body: { identifier: 'scoutid', items: [{ scoutid: 1, firstname: 'Jamie' }] } });
    const list = await client(m).members.list(45001, 67890, { section: 'cubs', sort: 'lastname' });
    expect(list).toEqual([{ scoutid: 1, firstname: 'Jamie' }]);
    expect(m.calls[0]!.url.pathname).toBe('/ext/members/contact/');
    expect(q(m.calls[0]!.url)).toEqual({
      action: 'getListOfMembers',
      sectionid: '45001',
      termid: '67890',
      section: 'cubs',
      sort: 'lastname',
    });
  });

  it('sets patrol with rank in one request', async () => {
    const m = mockFetch({ body: { ok: true } });
    await client(m).members.setPatrol(45001, 3100001, 12002, 2);
    expect(Object.fromEntries(m.calls[0]!.body!)).toEqual({
      scoutid: '3100001',
      column: 'patrolid',
      value: '12002',
      patrolleader: '2',
      sectionid: '45001',
      context: 'members',
    });
  });

  it('refuses erase without explicit confirmation, before any request', async () => {
    const m = mockFetch({ body: { ok: true } });
    const osm = client(m);
    await expect(osm.members.remove(1, 2, { type: 'erase', date: '2025-01-01' })).rejects.toThrow(/irreversible/);
    expect(m.calls).toHaveLength(0);
    await osm.members.remove(1, 2, { type: 'erase', date: '2025-01-01', confirmErase: true, additionalDataToDelete: ['badge'] });
    expect(m.calls[0]!.body!.get('additional_data_to_delete[0]')).toBe('badge');
  });

  it('sends removalWarnings member_ids as indexed fields', async () => {
    const m = mockFetch({ body: {} });
    await client(m).members.removalWarnings(45001, [7, 8]);
    expect(m.calls[0]!.url.pathname).toBe('/v3/members/contact/45001/removalWarnings');
    expect(m.calls[0]!.body!.toString()).toBe('member_ids%5B0%5D=7&member_ids%5B1%5D=8');
  });
});

describe('attendance', () => {
  it('marks members with JSON-encoded scouts', async () => {
    const m = mockFetch({ body: true });
    await client(m).attendance.mark(45002, 'cubs', 99, '2025-01-14', ['3100001', 3100002], 'Yes');
    const c = m.calls[0]!;
    expect(q(c.url)).toEqual({ action: 'update', sectionid: '45002', termid: '99' });
    expect(c.body!.get('scouts')).toBe('[3100001,3100002]');
    expect(c.body!.get('present')).toBe('Yes');
  });

  it('skips the request when there is nobody to mark', async () => {
    const m = mockFetch({ body: true });
    await client(m).attendance.mark(1, 'cubs', 1, '2025-01-14', [], 'Yes');
    expect(m.calls).toHaveLength(0);
  });

  it('fills defaults for an empty register', async () => {
    const m = mockFetch({ body: '' });
    expect(await client(m).attendance.register(1, 'cubs', 2)).toEqual({ items: [], meetings: {}, visitors: {}, parent_rota: {} });
  });
});

describe('finance', () => {
  it('validates that splits sum to the amount before sending', async () => {
    const m = mockFetch({ body: { status: true, data: [] } });
    const osm = client(m);
    await expect(
      osm.finance.createTransaction(1, {
        description: 'Subs',
        type: 'income',
        date: '2025-10-08',
        amount: 1000,
        categories: [{ category_id: 3, item_id: 0, amount: 900 }],
      }),
    ).rejects.toThrow(OsmValidationError);
    expect(m.calls).toHaveLength(0);
  });

  it('JSON-encodes categories', async () => {
    const m = mockFetch({ body: { status: true, error: null, data: [], meta: [] } });
    await client(m).finance.createTransaction(45003, {
      description: 'Subs',
      type: 'income',
      date: '2025-10-08',
      amount: 1000,
      categories: [{ category_id: 3, item_id: 0, amount: 1000 }],
    });
    const c = m.calls[0]!;
    expect(c.url.pathname).toBe('/v3/finances/accounting/financial_year/cashbook/transactions/section/45003');
    expect(JSON.parse(c.body!.get('categories')!)).toEqual([{ category_id: 3, item_id: 0, amount: 1000 }]);
  });
});

describe('helpers', () => {
  const terms: Term[] = [
    { termid: '1', sectionid: '9', name: 'Autumn', startdate: '2025-09-01', enddate: '2025-12-20', past: true },
    { termid: '2', sectionid: '9', name: 'Spring', startdate: '2026-01-05', enddate: '2026-04-01', past: false },
  ];

  it('picks the current, next or latest term', () => {
    expect(currentTerm(terms, new Date('2025-10-01'))?.termid).toBe('1');
    expect(currentTerm(terms, new Date('2025-12-25'))?.termid).toBe('2');
    expect(currentTerm(terms, new Date('2026-06-01'))?.termid).toBe('2');
    expect(currentTerm([])).toBeUndefined();
  });

  it('parses flexi-record column config', () => {
    expect(parseFlexiColumns({ config: '[{"id":"f_1","name":"Distance (km)","width":"150"}]' })).toEqual([
      { id: 'f_1', name: 'Distance (km)' },
    ]);
    expect(parseFlexiColumns({ config: 'not json' })).toEqual([]);
  });
});

describe('permissions', () => {
  it('compares numeric or string levels', async () => {
    const { hasPermission, PermissionLevel } = await import('../src/index.js');
    expect(hasPermission({ permissions: { member: 20 } }, 'member', PermissionLevel.Write)).toBe(true);
    expect(hasPermission({ permissions: { member: '10' } }, 'member', PermissionLevel.Write)).toBe(false);
    expect(hasPermission({ permissions: {} }, 'finance', PermissionLevel.Read)).toBe(false);
  });
});
