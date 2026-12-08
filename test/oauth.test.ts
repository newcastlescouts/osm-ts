import { describe, expect, it, vi } from 'vitest';
import { OsmOAuth, OsmOAuthError, OsmTokenManager } from '../src/index.js';
import { mockFetch } from './helpers.js';

const tokenBody = (access: string, refresh?: string) => ({
  access_token: access,
  refresh_token: refresh,
  token_type: 'Bearer',
  expires_in: 3600,
});

describe('OsmOAuth', () => {
  it('builds the authorization URL', () => {
    const oauth = new OsmOAuth({ clientId: 'cid', clientSecret: 's', redirectUri: 'https://app/cb' });
    const url = new URL(oauth.authorizationUrl({ state: 'xyz', scope: ['section:member:read', 'section:event:read'] }));
    expect(url.origin + url.pathname).toBe('https://www.onlinescoutmanager.co.uk/oauth/authorize');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'cid',
      redirect_uri: 'https://app/cb',
      scope: 'section:member:read section:event:read',
      state: 'xyz',
    });
  });

  it('exchanges a code for tokens', async () => {
    const m = mockFetch({ body: tokenBody('a1', 'r1') });
    const oauth = new OsmOAuth({ clientId: 'cid', clientSecret: 's', redirectUri: 'https://app/cb', fetch: m.fetch });
    const t = await oauth.exchangeCode('code123');
    expect(t).toMatchObject({ accessToken: 'a1', refreshToken: 'r1', tokenType: 'Bearer' });
    expect(t.expiresAt).toBeGreaterThan(Date.now());
    const body = Object.fromEntries(m.calls[0]!.body!);
    expect(body).toEqual({
      grant_type: 'authorization_code',
      code: 'code123',
      redirect_uri: 'https://app/cb',
      client_id: 'cid',
      client_secret: 's',
    });
  });

  it('throws OsmOAuthError with the OAuth error code', async () => {
    const m = mockFetch({ status: 400, body: { error: 'invalid_grant', error_description: 'expired' } });
    const oauth = new OsmOAuth({ clientId: 'cid', clientSecret: 's', fetch: m.fetch });
    const err: any = await oauth.refresh('r').catch((e: any) => e);
    expect(err).toBeInstanceOf(OsmOAuthError);
    expect(err.error).toBe('invalid_grant');
  });
});

describe('OsmTokenManager', () => {
  it('returns the cached token while fresh', async () => {
    const m = mockFetch({ body: tokenBody('new') });
    const oauth = new OsmOAuth({ clientId: 'c', clientSecret: 's', fetch: m.fetch });
    const mgr = new OsmTokenManager({
      oauth,
      tokens: { accessToken: 'cached', refreshToken: 'r', tokenType: 'Bearer', expiresAt: Date.now() + 3_600_000 },
    });
    expect(await mgr.provider({ forceRefresh: false })).toBe('cached');
    expect(m.calls).toHaveLength(0);
  });

  it('refreshes near expiry, keeps the old refresh token if none is returned, and persists', async () => {
    const m = mockFetch({ body: tokenBody('new') });
    const oauth = new OsmOAuth({ clientId: 'c', clientSecret: 's', fetch: m.fetch });
    const onTokens = vi.fn();
    const mgr = new OsmTokenManager({
      oauth,
      onTokens,
      tokens: { accessToken: 'old', refreshToken: 'r1', tokenType: 'Bearer', expiresAt: Date.now() + 1000 },
    });
    const [a, b] = await Promise.all([mgr.provider({ forceRefresh: false }), mgr.provider({ forceRefresh: false })]);
    expect([a, b]).toEqual(['new', 'new']);
    expect(m.calls).toHaveLength(1);
    expect(mgr.current?.refreshToken).toBe('r1');
    expect(onTokens).toHaveBeenCalledOnce();
  });

  it('uses client credentials when configured and no tokens exist', async () => {
    const m = mockFetch({ body: tokenBody('cc') });
    const oauth = new OsmOAuth({ clientId: 'c', clientSecret: 's', fetch: m.fetch });
    const mgr = new OsmTokenManager({ oauth, clientCredentialsScope: ['section:member:read'] });
    expect(await mgr.provider({ forceRefresh: false })).toBe('cc');
    expect(m.calls[0]!.body!.get('grant_type')).toBe('client_credentials');
    expect(m.calls[0]!.body!.get('scope')).toBe('section:member:read');
  });
});

describe('scope separator', () => {
  it('can join scopes the way league/oauth2-client does', () => {
    const oauth = new OsmOAuth({ clientId: 'c', clientSecret: 's', redirectUri: 'https://app/cb', scopeSeparator: ',' });
    const url = new URL(oauth.authorizationUrl({ state: 's', scope: ['section:member:read', 'section:member:write'] }));
    expect(url.searchParams.get('scope')).toBe('section:member:read,section:member:write');
  });
});
