import { OsmError, OsmOAuthError } from './errors.js';
import { DEFAULT_BASE_URL, type AccessTokenProvider } from './http.js';

/**
 * OAuth scopes. The community spec lists the read scopes below; OSM's
 * Developer Tools page shows the full set (there are `:write` variants and
 * more areas), so any string is accepted.
 */
export type OsmScope =
  | 'section:member:read'
  | 'section:member:write'
  | 'section:badge:read'
  | 'section:event:read'
  | 'section:programme:read'
  | (string & {});

export interface OsmTokenSet {
  accessToken: string;
  refreshToken?: string;
  /** Epoch ms when the access token expires, if OSM said. */
  expiresAt?: number;
  tokenType: string;
  scope?: string;
}

export interface OsmOAuthOptions {
  clientId: string;
  /** Keep this server-side. Never ship it to a browser. */
  clientSecret: string;
  /** Must match a redirect URI registered on the OSM application. */
  redirectUri?: string;
  baseUrl?: string;
  fetch?: typeof fetch;
  /**
   * How multiple scopes are joined. Defaults to a space (RFC 6749). PHP's
   * league/oauth2-client GenericProvider uses `,`; switch if OSM rejects a
   * multi-scope request.
   */
  scopeSeparator?: string;
}

/**
 * OAuth 2.0 helpers for OSM (`/oauth/authorize`, `/oauth/token`). Client
 * credentials go in the form body, as league/oauth2-client sends them.
 */
export class OsmOAuth {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;
  private readonly scopeSeparator: string;

  constructor(private readonly options: OsmOAuthOptions) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.scopeSeparator = options.scopeSeparator ?? ' ';
    const f = options.fetch ?? globalThis.fetch;
    if (!f) throw new Error('No fetch implementation available; pass options.fetch');
    this.fetchImpl = f.bind(globalThis);
  }

  /**
   * The URL to send the user to. `state` should be a random value you store
   * in the user's session and check on the callback to prevent CSRF.
   */
  authorizationUrl(params: { state: string; scope: readonly OsmScope[]; redirectUri?: string }): string {
    const redirectUri = params.redirectUri ?? this.options.redirectUri;
    if (!redirectUri) throw new Error('redirectUri is required');
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: this.options.clientId,
      redirect_uri: redirectUri,
      scope: params.scope.join(this.scopeSeparator),
      state: params.state,
    });
    return `${this.baseUrl}/oauth/authorize?${q}`;
  }

  /** Exchange the `code` from the redirect for tokens. */
  exchangeCode(code: string, redirectUri?: string): Promise<OsmTokenSet> {
    const uri = redirectUri ?? this.options.redirectUri;
    if (!uri) throw new Error('redirectUri is required');
    return this.token({ grant_type: 'authorization_code', code, redirect_uri: uri });
  }

  /** Get a new access token. OSM may rotate the refresh token: store the one returned. */
  refresh(refreshToken: string): Promise<OsmTokenSet> {
    return this.token({ grant_type: 'refresh_token', refresh_token: refreshToken });
  }

  /**
   * Client-credentials grant: acts as the user who owns the OSM application,
   * with no browser redirect. Suits scripts that only touch your own sections.
   * Not described in the community spec; confirm it is enabled for your app.
   */
  clientCredentials(scope: readonly OsmScope[]): Promise<OsmTokenSet> {
    return this.token({ grant_type: 'client_credentials', scope: scope.join(this.scopeSeparator) });
  }

  private async token(fields: Record<string, string>): Promise<OsmTokenSet> {
    const body = new URLSearchParams({
      ...fields,
      client_id: this.options.clientId,
      client_secret: this.options.clientSecret,
    });
    const res = await this.fetchImpl(`${this.baseUrl}/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
    });
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      // Fall through: a non-JSON body is reported as an OAuth error below.
    }
    if (!res.ok || typeof json.access_token !== 'string') {
      throw new OsmOAuthError(
        res.status,
        typeof json.error === 'string' ? json.error : undefined,
        typeof json.error_description === 'string'
          ? json.error_description
          : typeof json.message === 'string'
            ? json.message
            : undefined,
      );
    }
    const expiresIn = Number(json.expires_in);
    return {
      accessToken: json.access_token,
      refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : undefined,
      expiresAt: Number.isFinite(expiresIn) ? Date.now() + expiresIn * 1000 : undefined,
      tokenType: typeof json.token_type === 'string' ? json.token_type : 'Bearer',
      scope: typeof json.scope === 'string' ? json.scope : undefined,
    };
  }
}

export interface OsmTokenManagerOptions {
  oauth: OsmOAuth;
  /** Tokens loaded from storage. Omit when using `clientCredentialsScope`. */
  tokens?: OsmTokenSet;
  /** Fetch tokens with the client-credentials grant whenever none are usable. */
  clientCredentialsScope?: readonly OsmScope[];
  /** Called with every new token set, so you can persist it (refresh tokens rotate). */
  onTokens?: (tokens: OsmTokenSet) => void | Promise<void>;
  /** Refresh this long before expiry. Defaults to 60,000 ms. */
  refreshMarginMs?: number;
}

/**
 * Keeps an access token fresh. Pass `manager.provider` as the client's
 * `accessToken`. Concurrent callers share one refresh.
 */
export class OsmTokenManager {
  private tokens: OsmTokenSet | undefined;
  private pending: Promise<OsmTokenSet> | undefined;
  private readonly margin: number;

  constructor(private readonly options: OsmTokenManagerOptions) {
    this.tokens = options.tokens;
    this.margin = options.refreshMarginMs ?? 60_000;
    if (!this.tokens && !options.clientCredentialsScope) {
      throw new OsmError('OsmTokenManager needs tokens or clientCredentialsScope');
    }
  }

  get current(): Readonly<OsmTokenSet> | undefined {
    return this.tokens;
  }

  readonly provider: AccessTokenProvider = async ({ forceRefresh }) => {
    const t = this.tokens;
    const fresh = t && (t.expiresAt === undefined || t.expiresAt - this.margin > Date.now());
    if (t && fresh && !forceRefresh) return t.accessToken;
    return (await this.renew()).accessToken;
  };

  private renew(): Promise<OsmTokenSet> {
    this.pending ??= (async () => {
      try {
        const { oauth, clientCredentialsScope, onTokens } = this.options;
        const refreshToken = this.tokens?.refreshToken;
        let next: OsmTokenSet;
        if (refreshToken) next = await oauth.refresh(refreshToken);
        else if (clientCredentialsScope) next = await oauth.clientCredentials(clientCredentialsScope);
        else throw new OsmError('Access token expired and there is no refresh token');
        this.tokens = { ...next, refreshToken: next.refreshToken ?? refreshToken };
        await onTokens?.(this.tokens);
        return this.tokens;
      } finally {
        this.pending = undefined;
      }
    })();
    return this.pending;
  }
}
