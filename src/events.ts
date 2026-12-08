import type { RateLimitState } from './resilience/rate-limiter.js';

/**
 * Everything the client does to protect itself and OSM is reported as an
 * event, so you can log or alert on it. Events never contain tokens or
 * request bodies.
 */
export type OsmEvent =
  /** A request is being retried after `delayMs`. */
  | { type: 'retry'; method: string; url: string; attempt: number; delayMs: number; reason: string }
  /** OSM returned 429; all requests from this client pause for `retryAfterSeconds`. */
  | { type: 'rateLimited'; method: string; url: string; retryAfterSeconds: number }
  /** New rate-limit headers were read. */
  | { type: 'rateLimit'; state: Readonly<RateLimitState> }
  /** An endpoint sent `X-Deprecated`. Reported once per endpoint. */
  | { type: 'deprecated'; method: string; url: string; removalDate: string }
  /** OSM sent `X-Blocked`. Every client sharing this guard now refuses all requests. */
  | { type: 'blocked'; reason: string }
  /** An endpoint returned 410 Gone and will not be called again. */
  | { type: 'gone'; endpoint: string }
  /** Too many failed requests: the circuit opened and requests are refused until `retryAt` (epoch ms). */
  | { type: 'circuitOpen'; failures: number; retryAt: number }
  /** The cool-down ended; the next request is a trial. */
  | { type: 'circuitHalfOpen' }
  /** A trial request succeeded; normal operation resumed. */
  | { type: 'circuitClosed' };

export type OsmEventListener = (event: OsmEvent) => void;

/** Default listener: warns about events that need a human. */
export const warnOnImportantEvents: OsmEventListener = (e) => {
  switch (e.type) {
    case 'deprecated':
      console.warn(`[osm-ts] ${e.method} ${e.url} is deprecated by OSM and will be removed after ${e.removalDate}`);
      break;
    case 'blocked':
      console.warn(`[osm-ts] OSM has BLOCKED this application (X-Blocked: ${e.reason}). All requests are now refused.`);
      break;
    case 'circuitOpen':
      console.warn(
        `[osm-ts] ${e.failures} failed OSM requests: pausing all requests until ${new Date(e.retryAt).toISOString()}`,
      );
      break;
    case 'gone':
      console.warn(`[osm-ts] ${e.endpoint} returned 410 Gone and will not be called again`);
      break;
  }
};
