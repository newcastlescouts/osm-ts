import type { OsmEventListener } from '../events.js';
import { CircuitBreaker, type CircuitBreakerOptions } from './circuit-breaker.js';

export interface OsmGuardOptions {
  circuitBreaker?: CircuitBreakerOptions;
  /**
   * Restore a block recorded earlier (e.g. from your database). While set,
   * every request is refused.
   */
  blocked?: string;
  /** Receives `blocked`, `gone` and circuit events. */
  onEvent?: OsmEventListener;
}

/**
 * Application-wide protection. OSM blocks the application, not the user, so
 * a server acting for many users should share one guard between all its
 * clients:
 *
 * ```ts
 * const guard = new OsmGuard({ onEvent: log });
 * const clientFor = (token) => new OsmClient({ accessToken: token, guard });
 * ```
 *
 * Holds the circuit breaker, the `X-Blocked` latch and the list of
 * endpoints that returned 410 Gone.
 */
export class OsmGuard {
  readonly breaker: CircuitBreaker;
  private blockedReason: string | undefined;
  private readonly gone = new Set<string>();
  private readonly listeners = new Set<OsmEventListener>();

  constructor(options: OsmGuardOptions = {}) {
    this.breaker = new CircuitBreaker(options.circuitBreaker);
    this.blockedReason = options.blocked;
    if (options.onEvent) this.listeners.add(options.onEvent);
    this.breaker.onTransition((t) => {
      if (t.to === 'open') this.emit({ type: 'circuitOpen', failures: t.failures, retryAt: t.retryAt });
      else if (t.to === 'half-open') this.emit({ type: 'circuitHalfOpen' });
      else this.emit({ type: 'circuitClosed' });
    });
  }

  /** The `X-Blocked` reason, if OSM has blocked the application. */
  get blocked(): string | undefined {
    return this.blockedReason;
  }

  /** @internal */
  block(reason: string): void {
    const first = this.blockedReason === undefined;
    this.blockedReason = reason;
    if (first) this.emit({ type: 'blocked', reason });
  }

  /**
   * Allow requests again after a block. Only do this once you have fixed the
   * cause and OSM has confirmed the block is lifted: requests made while
   * blocked escalate it to a permanent block.
   */
  clearBlocked(): void {
    this.blockedReason = undefined;
  }

  /** @internal */
  markGone(endpoint: string): void {
    if (this.gone.has(endpoint)) return;
    this.gone.add(endpoint);
    this.emit({ type: 'gone', endpoint });
  }

  isGone(endpoint: string): boolean {
    return this.gone.has(endpoint);
  }

  /** Add a listener for guard events. Returns a function that removes it. */
  subscribe(listener: OsmEventListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: Parameters<OsmEventListener>[0]): void {
    for (const l of this.listeners) {
      try {
        l(event);
      } catch {
        // A listener must not break request handling.
      }
    }
  }
}
