export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitBreakerOptions {
  /** Failures within `windowMs` that open the circuit. Defaults to 5. */
  failureThreshold?: number;
  /** Sliding window for counting failures. Defaults to 60,000 ms. */
  windowMs?: number;
  /** First cool-down after opening. Doubles each time a trial fails. Defaults to 30,000 ms. */
  cooldownMs?: number;
  /** Cap on the cool-down. Defaults to 600,000 ms. */
  maxCooldownMs?: number;
  /** Clock, for tests. */
  now?: () => number;
}

/** The result of a finished request, as far as the breaker is concerned. */
export type Outcome = 'success' | 'failure' | 'neutral';

export interface CircuitTicket {
  /** True when this request is the single trial allowed while half-open. */
  readonly trial: boolean;
}

export type CircuitTransition =
  | { to: 'open'; failures: number; retryAt: number }
  | { to: 'half-open' }
  | { to: 'closed' };

/**
 * Stops an application that keeps making failing requests, because OSM
 * blocks applications that "frequently perform invalid requests".
 *
 * - closed: requests flow; failures are counted in a sliding window.
 * - open: after `failureThreshold` failures, every request is refused for the cool-down.
 * - half-open: after the cool-down, one trial request is let through. Success
 *   closes the circuit; failure reopens it with double the cool-down.
 *
 * Neutral outcomes (429s, cancelled requests, retries) neither count as a
 * failure nor close the circuit.
 */
export class CircuitBreaker {
  private readonly threshold: number;
  private readonly windowMs: number;
  private readonly baseCooldownMs: number;
  private readonly maxCooldownMs: number;
  private readonly now: () => number;

  private failures: number[] = [];
  private openedUntil = 0;
  private cooldownMs: number;
  private opened = false;
  private trialInFlight = false;
  private listener?: (t: CircuitTransition) => void;

  constructor(options: CircuitBreakerOptions = {}) {
    this.threshold = options.failureThreshold ?? 5;
    this.windowMs = options.windowMs ?? 60_000;
    this.baseCooldownMs = options.cooldownMs ?? 30_000;
    this.maxCooldownMs = options.maxCooldownMs ?? 600_000;
    this.now = options.now ?? Date.now;
    this.cooldownMs = this.baseCooldownMs;
    if (this.threshold < 1) throw new RangeError('failureThreshold must be at least 1');
  }

  /** @internal Used by the guard to forward transitions as events. */
  onTransition(listener: (t: CircuitTransition) => void): void {
    this.listener = listener;
  }

  get state(): CircuitState {
    if (!this.opened) return 'closed';
    return this.now() >= this.openedUntil ? 'half-open' : 'open';
  }

  /** Failures currently inside the window. */
  get recentFailures(): number {
    this.prune();
    return this.failures.length;
  }

  /**
   * Ask to send a request. Returns a ticket, or the epoch ms when the next
   * trial will be allowed if the request must be refused.
   */
  acquire(): CircuitTicket | { refusedUntil: number } {
    if (!this.opened) return { trial: false };
    const now = this.now();
    if (now < this.openedUntil) return { refusedUntil: this.openedUntil };
    if (this.trialInFlight) return { refusedUntil: now + 1000 };
    this.trialInFlight = true;
    this.listener?.({ to: 'half-open' });
    return { trial: true };
  }

  /** Report how a request that got a ticket ended. */
  settle(ticket: CircuitTicket, outcome: Outcome): void {
    if (ticket.trial) {
      this.trialInFlight = false;
      if (outcome === 'success') this.close();
      else if (outcome === 'failure') this.open(this.failures.length + 1, Math.min(this.cooldownMs * 2, this.maxCooldownMs));
      return;
    }
    if (outcome !== 'failure' || this.opened) return;
    const now = this.now();
    this.failures.push(now);
    this.prune();
    if (this.failures.length >= this.threshold) this.open(this.failures.length, this.baseCooldownMs);
  }

  /** Close the circuit and forget past failures. */
  reset(): void {
    this.close();
  }

  private open(failures: number, cooldownMs: number): void {
    this.opened = true;
    this.cooldownMs = cooldownMs;
    this.openedUntil = this.now() + cooldownMs;
    this.listener?.({ to: 'open', failures, retryAt: this.openedUntil });
  }

  private close(): void {
    const wasOpen = this.opened;
    this.opened = false;
    this.failures = [];
    this.cooldownMs = this.baseCooldownMs;
    this.trialInFlight = false;
    if (wasOpen) this.listener?.({ to: 'closed' });
  }

  private prune(): void {
    const cutoff = this.now() - this.windowMs;
    while (this.failures.length > 0 && this.failures[0]! <= cutoff) this.failures.shift();
  }
}
