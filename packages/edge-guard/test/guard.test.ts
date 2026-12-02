import { describe, expect, it, vi } from 'vitest';
import { ProblemError } from '@qmath/shared-lambda';
import { createEdgeGuard } from '../src/index.js';
import type { OriginSecrets, SecretSource } from '../src/index.js';

const CURRENT = 'c'.repeat(43);
const PREVIOUS = 'p'.repeat(43);

function source(initial: OriginSecrets, afterRefresh: OriginSecrets = initial) {
  const refresh = vi.fn(() => Promise.resolve(afterRefresh));
  const secrets: SecretSource = { get: () => Promise.resolve(initial), refreshIfStale: refresh };
  return { secrets, refresh };
}

async function rejection(promise: Promise<void>): Promise<ProblemError> {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ProblemError);
  return error as ProblemError;
}

describe('edge guard', () => {
  it('accepts the current and the previous secret', async () => {
    const { secrets, refresh } = source({ current: CURRENT, previous: PREVIOUS });
    const guard = createEdgeGuard({ secrets });
    await guard.assertOrigin({ headers: { 'x-qmath-origin': CURRENT } });
    await guard.assertOrigin({ headers: { 'X-Qmath-Origin': PREVIOUS } });
    expect(refresh).not.toHaveBeenCalled();
  });

  it('accepts a bare headers map as well as an API Gateway event', async () => {
    const guard = createEdgeGuard({ secrets: source({ current: CURRENT }).secrets });
    await guard.assertOrigin({ 'x-qmath-origin': CURRENT });
  });

  it('rejects a wrong secret with 403 ORIGIN_FORBIDDEN', async () => {
    const onReject = vi.fn();
    const guard = createEdgeGuard({ secrets: source({ current: CURRENT }).secrets, onReject });
    const error = await rejection(guard.assertOrigin({ headers: { 'x-qmath-origin': 'wrong' } }));
    expect(error.status).toBe(403);
    expect(error.code).toBe('ORIGIN_FORBIDDEN');
    expect(onReject).toHaveBeenCalledWith('mismatch');
  });

  it('rejects a missing or empty header without loading secrets', async () => {
    const { secrets, refresh } = source({ current: CURRENT });
    const get = vi.spyOn(secrets, 'get');
    const onReject = vi.fn();
    const guard = createEdgeGuard({ secrets, onReject });
    for (const event of [{ headers: {} }, { headers: null }, { headers: { 'x-qmath-origin': '' } }, undefined]) {
      const error = await rejection(guard.assertOrigin(event));
      expect(error.status).toBe(403);
    }
    expect(onReject).toHaveBeenCalledTimes(4);
    expect(onReject).toHaveBeenCalledWith('missing');
    expect(get).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('reloads once on a mismatch so a just-rotated secret is accepted', async () => {
    const rotated = 'r'.repeat(43);
    const { secrets, refresh } = source({ current: CURRENT }, { current: rotated, previous: CURRENT });
    const guard = createEdgeGuard({ secrets });
    await guard.assertOrigin({ headers: { 'x-qmath-origin': rotated } });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('refuses with 503 and reports the error when the secrets cannot be loaded', async () => {
    const failure = new Error('extension down');
    const onError = vi.fn();
    const guard = createEdgeGuard({
      secrets: { get: () => Promise.reject(failure), refreshIfStale: () => Promise.reject(failure) },
      onError,
    });
    const error = await rejection(guard.assertOrigin({ headers: { 'x-qmath-origin': CURRENT } }));
    expect(error.status).toBe(503);
    expect(error.code).toBe('DEPENDENCY_UNAVAILABLE');
    expect(onError).toHaveBeenCalledWith(failure);
  });

  it('never leaks the presented value into the problem', async () => {
    const guard = createEdgeGuard({ secrets: source({ current: CURRENT }).secrets });
    const error = await rejection(guard.assertOrigin({ headers: { 'x-qmath-origin': 'attacker-value-123' } }));
    expect(JSON.stringify(error.toProblem('01JFABCDEFGHJKMNPQRSTVWXYZ', 'https://x.invalid'))).not.toContain(
      'attacker-value-123',
    );
  });
});
