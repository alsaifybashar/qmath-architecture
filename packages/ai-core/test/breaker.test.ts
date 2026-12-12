import { describe, expect, it } from 'vitest';
import { BreakerOpenError, CircuitBreaker } from '../src/index.js';

function setup() {
  let t = 0;
  const changes: string[] = [];
  const b = new CircuitBreaker({ failureThreshold: 2, openMs: 1000, now: () => t, onChange: (s) => changes.push(s) });
  return { b, changes, tick: (ms: number) => (t += ms) };
}

describe('CircuitBreaker', () => {
  it('opens after repeated failures and rejects calls', () => {
    const { b, changes } = setup();
    b.acquire();
    b.failure('ThrottlingException');
    expect(b.current).toBe('CLOSED');
    b.acquire();
    b.failure('TimeoutError');
    expect(b.current).toBe('OPEN');
    expect(() => b.acquire()).toThrow(BreakerOpenError);
    expect(changes).toEqual(['OPEN']);
  });

  it('a success resets the failure count', () => {
    const { b } = setup();
    b.failure('x');
    b.success();
    b.failure('x');
    expect(b.current).toBe('CLOSED');
  });

  it('half-opens after the cooldown, lets one probe through and closes on success', () => {
    const { b, changes, tick } = setup();
    b.failure('x');
    b.failure('x');
    tick(1000);
    expect(b.current).toBe('HALF_OPEN');
    b.acquire();
    expect(() => b.acquire()).toThrow(BreakerOpenError);
    b.success();
    expect(b.current).toBe('CLOSED');
    expect(changes).toEqual(['OPEN', 'HALF_OPEN', 'CLOSED']);
  });

  it('reopens when the probe fails, and a released probe lets the next one through', () => {
    const { b, tick } = setup();
    b.failure('x');
    b.failure('x');
    tick(1000);
    b.acquire();
    b.release();
    b.acquire();
    b.failure('x');
    expect(b.current).toBe('OPEN');
  });
});
