import { afterEach, describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { allows, CONSENT_PATH, getConsent, resetConsentCache, setConsent, hashText, loadServerConsent, POLICY_VERSION, syncConsent, unsyncedHash, type Consent } from './consent';
import { consentMessages } from './messages';

const CHOICE: Consent = { analytics: true, deviceSignals: false, marketingEmail: false, policyVersion: POLICY_VERSION };
const memory = () => {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
};

describe('allows', () => {
  it('lets essential through always and the rest only with consent', () => {
    expect(allows(undefined, 'essential')).toBe(true);
    expect(allows(undefined, 'analytics')).toBe(false);
    expect(allows(CHOICE, 'analytics')).toBe(true);
    expect(allows(CHOICE, 'deviceSignals')).toBe(false);
  });
});

describe('syncConsent', () => {
  it('PUTs the contract body with the banner hash and clears the unsynced mark', async () => {
    const storage = memory();
    storage.setItem('qm:consent:unsynced', 'old');
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{}', { status: 200 }));
    expect(await syncConsent(CHOICE, 'h1', fetchImpl, storage)).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe(CONSENT_PATH);
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({ analytics: true, deviceSignals: false, marketingEmail: false, policyVersion: POLICY_VERSION, bannerHash: 'h1' });
    expect(unsyncedHash(storage)).toBeUndefined();
  });

  it('keeps the choice marked unsynced before sign-in or when offline, and gives up on any other 4xx', async () => {
    const storage = memory();
    expect(await syncConsent(CHOICE, 'h1', vi.fn<typeof fetch>(async () => new Response(null, { status: 401 })), storage)).toBe(false);
    expect(unsyncedHash(storage)).toBe('h1');
    expect(await syncConsent(CHOICE, 'h2', vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }), storage)).toBe(false);
    expect(unsyncedHash(storage)).toBe('h2');
    expect(await syncConsent(CHOICE, 'h3', vi.fn<typeof fetch>(async () => new Response(null, { status: 400 })), storage)).toBe(false);
    expect(unsyncedHash(storage)).toBeUndefined();
  });
});

describe('loadServerConsent', () => {
  it('adopts a recorded choice for the current policy only', async () => {
    const reply = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
    expect(await loadServerConsent(reply({ ...CHOICE, updatedAt: '2026-12-01T10:00:00Z' }))).toEqual(CHOICE);
    expect(await loadServerConsent(reply({ ...CHOICE, policyVersion: 'old', updatedAt: '2026-01-01T10:00:00Z' }))).toBe('none');
    expect(await loadServerConsent(reply({ analytics: false, deviceSignals: false, marketingEmail: false, policyVersion: POLICY_VERSION }))).toBe('none');
    expect(await loadServerConsent(reply({ code: 'UNAUTHENTICATED' }, 401))).toBeUndefined();
    expect(await loadServerConsent(vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toBeUndefined();
  });
});

describe('banner', () => {
  it('hashes the banner text as SHA-256 hex', async () => {
    expect(await hashText('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });

  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map(consentMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
    for (const v of Object.values(sv ?? {})) expect(v).toMatch(/\S/);
  });
});

describe('blocked storage', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'localStorage');
    resetConsentCache();
  });

  it('keeps working for the page when reading localStorage throws', () => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('blocked', 'SecurityError');
      },
    });
    expect(getConsent()).toBeUndefined();
    expect(() => setConsent(CHOICE)).not.toThrow();
    expect(getConsent()).toEqual(CHOICE);
    expect(unsyncedHash()).toBeUndefined();
  });
});
