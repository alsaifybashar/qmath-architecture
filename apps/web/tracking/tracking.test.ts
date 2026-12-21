import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetConsentCache, setConsent, getConsent, type Consent } from '../features/consent/consent';
import { collectDeviceSignals } from './device';
import { createTracker, EVENTS_PATH, sendBatch } from './tracker';

const consent = (analytics: boolean, deviceSignals: boolean): Consent => ({ analytics, deviceSignals, marketingEmail: false, policyVersion: '2026-12-01' });
const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
};

afterEach(() => resetConsentCache());

function setup(initial: Consent | undefined) {
  let current = initial;
  const sent: unknown[] = [];
  const send = vi.fn(async (body: string, _key: string) => (sent.push(...(JSON.parse(body) as { events: unknown[] }).events), true));
  const tracker = createTracker({ consent: () => current, send, sessionId: () => 'S', now: () => new Date('2026-12-13T10:00:00Z') });
  return { tracker, send, sent, set: (c: Consent | undefined) => (current = c) };
}

describe('tracker', () => {
  it('sends nothing but essential events before consent', async () => {
    const { tracker, sent } = setup(undefined);
    tracker.track('page.view', 'analytics', { path: '/en' });
    tracker.track('device.signals', 'deviceSignals', {}, { device: { theme: 'dark' } });
    tracker.track('app.error', 'essential', { code: 'X' });
    await tracker.flush();
    expect(sent).toEqual([{ name: 'app.error', ts: '2026-12-13T10:00:00.000Z', category: 'essential', sessionId: expect.not.stringMatching(/^S$/), props: { code: 'X' } }]);
  });

  it('asks for the session ID once, at the first consented event: an essential event before consent stores none', () => {
    const sessionId = vi.fn(() => 'S');
    const state: { consent?: Consent } = {};
    const tracker = createTracker({ consent: () => state.consent, send: async () => true, sessionId });
    tracker.track('page.view', 'analytics', { path: '/en' });
    tracker.track('device.signals', 'deviceSignals');
    expect(sessionId).not.toHaveBeenCalled();
    tracker.track('app.error', 'essential', { code: 'X' });
    expect(sessionId).not.toHaveBeenCalled();
    state.consent = consent(true, false);
    tracker.track('page.view', 'analytics', { path: '/en' });
    tracker.track('page.view', 'analytics', { path: '/sv' });
    expect(sessionId).toHaveBeenCalledTimes(1);
  });

  it('drops queued events of a withdrawn category before the next send', async () => {
    const { tracker, sent, set } = setup(consent(true, true));
    tracker.track('page.view', 'analytics');
    tracker.track('device.signals', 'deviceSignals');
    set(consent(false, true));
    tracker.applyConsent();
    expect(tracker.size()).toBe(1);
    await tracker.flush();
    expect(sent.map((e) => (e as { name: string }).name)).toEqual(['device.signals']);
  });

  it('also re-checks consent at flush time, even without applyConsent', async () => {
    const { tracker, send, set } = setup(consent(true, false));
    tracker.track('page.view', 'analytics');
    set(undefined);
    await tracker.flush();
    expect(send).not.toHaveBeenCalled();
  });

  it('sends batches of at most 50 and retries a failed batch once', async () => {
    const { tracker, send } = setup(consent(true, false));
    for (let i = 0; i < 120; i++) tracker.track('page.view', 'analytics');
    send.mockResolvedValueOnce(false);
    await tracker.flush();
    const sizes = send.mock.calls.map(([body]) => (JSON.parse(body) as { events: unknown[] }).events.length);
    expect(sizes).toEqual([50, 50, 50, 20]);
    const keys = send.mock.calls.map(([, key]) => key);
    expect(keys[1]).toBe(keys[0]);
    expect(new Set(keys).size).toBe(3);
  });

  it('never throws into the UI, even when sending throws', async () => {
    const tracker = createTracker({ consent: () => consent(true, true), send: () => Promise.reject(new Error('boom')), sessionId: () => 'S' });
    tracker.track('page.view', 'analytics');
    await expect(tracker.flush()).resolves.toBeUndefined();
    const broken = createTracker({ consent: () => { throw new Error('storage'); }, send: async () => true, sessionId: () => 'S' });
    expect(() => broken.track('page.view', 'analytics')).not.toThrow();
    await expect(broken.flush()).resolves.toBeUndefined();
  });
});

describe('sendBatch', () => {
  it('posts with keepalive to the analytics route; 4xx is final, 5xx and network errors retry', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(null, { status: 202 }));
    expect(await sendBatch('{}', 'K', fetchImpl)).toBe(true);
    expect(fetchImpl.mock.calls[0]?.[0]).toBe(EVENTS_PATH);
    expect(fetchImpl.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', keepalive: true, credentials: 'same-origin', headers: { 'idempotency-key': 'K' } });
    expect(await sendBatch('{}', 'K', vi.fn<typeof fetch>(async () => new Response(null, { status: 401 })))).toBe(true);
    expect(await sendBatch('{}', 'K', vi.fn<typeof fetch>(async () => new Response(null, { status: 503 })))).toBe(false);
    expect(await sendBatch('{}', 'K', vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toBe(false);
  });
});

describe('collectDeviceSignals', () => {
  it('reads what a Chromium browser exposes', async () => {
    const signals = await collectDeviceSignals({
      navigator: {
        connection: { type: 'wifi', effectiveType: '4g', downlink: 10 },
        getBattery: async () => ({ level: 0.42, charging: false }),
        mediaDevices: { enumerateDevices: async () => [{ kind: 'audiooutput' }, { kind: 'audioinput' }, { kind: 'audiooutput' }] },
      },
      screen: { width: 1920, height: 1080, orientation: { type: 'landscape-primary' } },
      devicePixelRatio: 2,
      matchMedia: () => ({ matches: true }),
    });
    expect(signals).toMatchObject({ networkType: 'wifi', effectiveType: '4g', downlinkMbps: 10, batteryLevel: 42, charging: false, orientation: 'landscape-primary', audioOutputs: 2, screenWidth: 1920, screenHeight: 1080, pixelRatio: 2, theme: 'dark' });
    expect(typeof signals['timeZone']).toBe('string');
  });

  it('skips what a browser does not support, and survives APIs that throw', async () => {
    const signals = await collectDeviceSignals({
      navigator: { getBattery: () => Promise.reject(new Error('not allowed')), mediaDevices: {} },
      screen: { width: 390, height: 844 },
    });
    expect(Object.keys(signals).sort()).toEqual(['screenHeight', 'screenWidth', 'timeZone']);
  });
});

describe('consent store', () => {
  it('notifies listeners at once and asks again for an outdated policy', async () => {
    const storage = memory();
    const { subscribe } = await import('../features/consent/consent');
    const seen: unknown[] = [];
    subscribe((c) => seen.push(c?.analytics));
    setConsent(consent(true, false), storage);
    expect(seen).toEqual([true]);
    resetConsentCache();
    expect(getConsent(storage)?.analytics).toBe(true);
    resetConsentCache();
    storage.setItem('qm:consent', JSON.stringify({ ...consent(true, true), policyVersion: '2020-01-01' }));
    expect(getConsent(storage)).toBeUndefined();
    resetConsentCache();
    storage.setItem('qm:consent', '{broken');
    expect(getConsent(storage)).toBeUndefined();
  });
});
