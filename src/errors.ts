/** Base class for every error thrown by this library. */
export class OsmError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
  }
}

/** The request that failed. Never includes the access token or the request body. */
export interface OsmRequestInfo {
  method: string;
  /** Path and query string, e.g. `/ext/members/contact/?action=getListOfMembers&sectionid=1` */
  url: string;
}

// ------------------------------------------------------------------ HTTP status errors

/** OSM answered with a non-2xx status. Subclasses narrow it down. */
export class OsmHttpError extends OsmError {
  constructor(
    readonly status: number,
    readonly request: OsmRequestInfo,
    /** The response body, truncated to 2,000 characters. */
    readonly body: string,
  ) {
    super(`OSM returned HTTP ${status} for ${request.method} ${request.url}`);
  }
}

/** 401/403: the token is missing, expired or revoked, or lacks the scope or section permission needed. */
export class OsmAuthError extends OsmHttpError {}

/** 404. */
export class OsmNotFoundError extends OsmHttpError {}

/** 410: OSM removed this endpoint. The client will not call it again. */
export class OsmGoneError extends OsmHttpError {}

/** 5xx, after any retries. */
export class OsmServerError extends OsmHttpError {}

// ------------------------------------------------------------------ Protection errors

/**
 * Rate limited, either by OSM (429) or by the client, which refuses to wait
 * longer than `maxWaitMs` for quota.
 */
export class OsmRateLimitError extends OsmError {
  constructor(
    readonly request: OsmRequestInfo,
    /** How long to wait, if known. */
    readonly retryAfterSeconds: number | undefined,
    /** True if the client refused before contacting OSM. */
    readonly preemptive: boolean,
  ) {
    super(
      preemptive
        ? `Not calling OSM: rate-limit quota exhausted (${request.method} ${request.url})` +
            (retryAfterSeconds !== undefined ? `; resets in ${retryAfterSeconds}s` : '')
        : `OSM rate limit exceeded for ${request.method} ${request.url}` +
            (retryAfterSeconds !== undefined ? `; retry after ${retryAfterSeconds}s` : ''),
    );
  }
}

/**
 * The circuit breaker is open: too many recent requests failed, so the
 * client is refusing requests to avoid OSM blocking the application.
 */
export class OsmCircuitOpenError extends OsmError {
  constructor(
    readonly request: OsmRequestInfo,
    /** Epoch ms when a trial request will next be allowed. */
    readonly retryAt: number,
  ) {
    super(
      `Not calling OSM: too many recent failures. Requests resume after ${new Date(retryAt).toISOString()} ` +
        `(${request.method} ${request.url})`,
    );
  }
}

/**
 * OSM sent `X-Blocked`: the application is blocked for invalid data or
 * unauthorised access. Requests made while blocked escalate to a permanent
 * block, so every client sharing the guard refuses all requests until
 * `guard.clearBlocked()` is called deliberately.
 */
export class OsmBlockedError extends OsmError {
  constructor(
    readonly request: OsmRequestInfo,
    /** The `X-Blocked` header value. */
    readonly reason: string,
  ) {
    super(`OSM has blocked this application (X-Blocked: ${reason}). All requests are refused.`);
  }
}

// ------------------------------------------------------------------ Other failures

/** 2xx, but the body reports failure (`status: false`, `ok: false`, `false`, or an `error` string). */
export class OsmApiError extends OsmError {
  constructor(
    readonly request: OsmRequestInfo,
    readonly apiError: string,
    readonly body: unknown,
  ) {
    super(`OSM reported an error for ${request.method} ${request.url}: ${apiError}`);
  }
}

/** The response body was not valid JSON. */
export class OsmParseError extends OsmError {
  constructor(
    readonly request: OsmRequestInfo,
    readonly body: string,
    cause: unknown,
  ) {
    super(`Could not parse OSM response for ${request.method} ${request.url}`, { cause });
  }
}

/** The request never got a response (DNS, connection reset, timeout), after any retries. */
export class OsmNetworkError extends OsmError {
  constructor(
    readonly request: OsmRequestInfo,
    cause: unknown,
  ) {
    super(`Could not reach OSM for ${request.method} ${request.url}`, { cause });
  }
}

/** Input rejected by the client before anything was sent. Not counted against the circuit breaker. */
export class OsmValidationError extends OsmError {}

/** The OAuth token endpoint refused a grant. */
export class OsmOAuthError extends OsmError {
  constructor(
    readonly status: number,
    /** The OAuth `error` code, e.g. `invalid_grant`. */
    readonly error: string | undefined,
    readonly errorDescription: string | undefined,
  ) {
    super(
      `OSM OAuth error (HTTP ${status})${error ? `: ${error}` : ''}${errorDescription ? ` - ${errorDescription}` : ''}`,
    );
  }
}
