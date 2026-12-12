export type BreakerState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface BreakerOptions {
  failureThreshold?: number;
  openMs?: number;
  now?: () => number;
  /** Hook for ai.circuit.changed. Carries no user data. */
  onChange?: (state: BreakerState, reason: string) => void;
}

export class BreakerOpenError extends Error {
  constructor() {
    super('Circuit breaker is open');
    this.name = 'BreakerOpenError';
  }
}

// shortcut: state is per function instance; share it through tutor.breakers when TUT-04 wires the pipeline.
export class CircuitBreaker {
  private state: BreakerState = 'CLOSED';
  private failures = 0;
  private openedAt = 0;
  private probing = false;
  private readonly threshold: number;
  private readonly openMs: number;
  private readonly now: () => number;
  private readonly onChange: ((state: BreakerState, reason: string) => void) | undefined;

  constructor(opts: BreakerOptions = {}) {
    this.threshold = opts.failureThreshold ?? 5;
    this.openMs = opts.openMs ?? 30_000;
    this.now = opts.now ?? Date.now;
    this.onChange = opts.onChange;
  }

  get current(): BreakerState {
    if (this.state === 'OPEN' && this.now() - this.openedAt >= this.openMs) this.set('HALF_OPEN', 'cooldown elapsed');
    return this.state;
  }

  /** Throws BreakerOpenError when the call must not run. In HALF_OPEN only one probe runs at a time. */
  acquire(): void {
    const s = this.current;
    if (s === 'OPEN' || (s === 'HALF_OPEN' && this.probing)) throw new BreakerOpenError();
    if (s === 'HALF_OPEN') this.probing = true;
  }

  success(): void {
    this.failures = 0;
    this.probing = false;
    if (this.state !== 'CLOSED') this.set('CLOSED', 'probe succeeded');
  }

  failure(reason: string): void {
    this.probing = false;
    this.failures += 1;
    if (this.state === 'HALF_OPEN' || this.failures >= this.threshold) {
      this.openedAt = this.now();
      this.failures = 0;
      this.set('OPEN', reason);
    }
  }

  /** Releases a probe that ended without a verdict (for example a client error). */
  release(): void {
    this.probing = false;
  }

  private set(state: BreakerState, reason: string): void {
    if (this.state === state) return;
    this.state = state;
    this.onChange?.(state, reason);
  }
}
