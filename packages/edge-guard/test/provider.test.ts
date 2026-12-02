import { describe, expect, it, vi } from 'vitest';
import { OriginSecretProvider } from '../src/index.js';
import type { FetchFn } from '../src/index.js';

const CURRENT = 'c'.repeat(43);
const PREVIOUS = 'p'.repeat(43);

function extension(values: { AWSCURRENT?: string; AWSPREVIOUS?: string }, calls: string[] = []): FetchFn {
  return (url) => {
    calls.push(url);
    const stage = new URL(url).searchParams.get('versionStage') as 'AWSCURRENT' | 'AWSPREVIOUS';
    const value = values[stage];
    return Promise.resolve({
      ok: value !== undefined,
      json: () => Promise.resolve({ SecretString: value }),
    });
  };
}

describe('OriginSecretProvider', () => {
  it('loads current and previous through the extension and caches them', async () => {
    const calls: string[] = [];
    let now = 0;
    const provider = new OriginSecretProvider({
      secretId: 'edge/origin-verify',
      fetchFn: extension({ AWSCURRENT: CURRENT, AWSPREVIOUS: PREVIOUS }, calls),
      now: () => now,
    });
    expect(await provider.get()).toEqual({ current: CURRENT, previous: PREVIOUS });
    expect(calls).toHaveLength(2);
    expect(calls[0]).toContain('secretId=edge%2Forigin-verify');
    now = 30_000;
    await provider.get();
    expect(calls).toHaveLength(2);
    now = 61_000;
    await provider.get();
    expect(calls).toHaveLength(4);
  });

  it('works when the secret was never rotated', async () => {
    const provider = new OriginSecretProvider({ secretId: 's', fetchFn: extension({ AWSCURRENT: CURRENT }) });
    expect(await provider.get()).toEqual({ current: CURRENT });
  });

  it('fails when there is no current value, the value is too short, or the id is missing', async () => {
    await expect(new OriginSecretProvider({ secretId: 's', fetchFn: extension({}) }).get()).rejects.toThrow();
    await expect(
      new OriginSecretProvider({ secretId: 's', fetchFn: extension({ AWSCURRENT: 'short' }) }).get(),
    ).rejects.toThrow(/too short/);
    vi.stubEnv('QMATH_ORIGIN_SECRET_ID', '');
    await expect(new OriginSecretProvider({ fetchFn: extension({ AWSCURRENT: CURRENT }) }).get()).rejects.toThrow(
      /not configured/,
    );
    vi.unstubAllEnvs();
  });

  it('ignores a malformed previous value but still serves the current one', async () => {
    const provider = new OriginSecretProvider({
      secretId: 's',
      fetchFn: extension({ AWSCURRENT: CURRENT, AWSPREVIOUS: 'short' }),
    });
    expect(await provider.get()).toEqual({ current: CURRENT });
  });

  it('limits forced refreshes to one per cooldown', async () => {
    const calls: string[] = [];
    let now = 0;
    const provider = new OriginSecretProvider({
      secretId: 's',
      fetchFn: extension({ AWSCURRENT: CURRENT }, calls),
      now: () => now,
    });
    await provider.get();
    await provider.refreshIfStale();
    expect(calls).toHaveLength(2);
    now = 11_000;
    await provider.refreshIfStale();
    expect(calls).toHaveLength(4);
  });
});
