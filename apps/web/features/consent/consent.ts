import type { ProfileComponents } from '@qmath/contracts/api';

export type Consent = ProfileComponents['schemas']['ConsentState'];
export type Category = 'essential' | 'analytics' | 'deviceSignals';

/** Bump when the privacy policy or the banner changes: every stored choice is then asked for again. */
export const POLICY_VERSION = '2026-12-01';
export const CONSENT_PATH = '/api/profile/v1/me/consent';

const KEY = 'qm:consent';
const UNSYNCED = 'qm:consent:unsynced';

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
// Reading localStorage throws (SecurityError) when the browser blocks storage; consent then lives for this page only.
const local = (): Store | undefined => {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
};

// The unsynced mark lives for this browser session only, so a choice left on a shared computer is never recorded
// for the next student who signs in there.
const session = (): Store | undefined => {
  try {
    return globalThis.sessionStorage;
  } catch {
    return undefined;
  }
};

function parseConsent(value: unknown): Consent | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const v = value as Record<string, unknown>;
  const flags = ['analytics', 'deviceSignals', 'marketingEmail'] as const;
  if (!flags.every((k) => typeof v[k] === 'boolean') || v['policyVersion'] !== POLICY_VERSION) return undefined;
  return { analytics: v['analytics'] as boolean, deviceSignals: v['deviceSignals'] as boolean, marketingEmail: v['marketingEmail'] as boolean, policyVersion: POLICY_VERSION };
}

let current: Consent | undefined;
let loaded = false;
const listeners = new Set<(c: Consent | undefined) => void>();

/** The choice on this device; undefined until the student has made one for the current policy. */
export function getConsent(storage: Store | undefined = local()): Consent | undefined {
  if (!loaded) {
    loaded = true;
    try {
      current = parseConsent(JSON.parse(storage?.getItem(KEY) ?? 'null'));
    } catch {
      current = undefined;
    }
  }
  return current;
}

/** Applies at once on this device: listeners (the tracker) drop withdrawn categories before anything else is sent. */
export function setConsent(consent: Consent, storage: Store | undefined = local()): void {
  current = consent;
  loaded = true;
  try {
    storage?.setItem(KEY, JSON.stringify(consent));
  } catch {
    // Storage disabled: the choice holds for this page view.
  }
  for (const listener of listeners) listener(consent);
}

export function subscribe(listener: (c: Consent | undefined) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function allows(consent: Consent | undefined, category: Category): boolean {
  return category === 'essential' || consent?.[category] === true;
}

/** For tests: forget the in-memory copy. */
export function resetConsentCache(): void {
  loaded = false;
  current = undefined;
  listeners.clear();
}

/**
 * Records the choice in the profile ledger (`PUT /api/profile/v1/me/consent`). Before sign-in the route answers 401:
 * the choice stays only on this device, marked unsynced, and is sent again on a later page load (README §11.3).
 */
export async function syncConsent(consent: Consent, bannerHash: string, fetchImpl: typeof fetch = fetch, storage: Store | undefined = session()): Promise<boolean> {
  let ok: boolean;
  let retry = true;
  try {
    const response = await fetchImpl(CONSENT_PATH, {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...consent, bannerHash }),
    });
    ok = response.ok;
    // Only "not signed in yet" is worth sending again; any other 4xx would fail the same way forever.
    retry = response.status === 401 || response.status >= 500;
  } catch {
    ok = false;
  }
  try {
    if (ok || !retry) storage?.removeItem(UNSYNCED);
    else storage?.setItem(UNSYNCED, bannerHash);
  } catch {
    // Nothing to remember.
  }
  return ok;
}

/** The banner hash of a choice not yet recorded on the server, if any. */
export function unsyncedHash(storage: Store | undefined = session()): string | undefined {
  try {
    return storage?.getItem(UNSYNCED) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * The signed-in student's recorded choice, so a new device need not ask again. `'none'` when signed in without a
 * record for the current policy (ask); undefined when signed out or unreachable.
 */
export async function loadServerConsent(fetchImpl: typeof fetch = fetch): Promise<Consent | 'none' | undefined> {
  try {
    const response = await fetchImpl(CONSENT_PATH, { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!response.ok) return undefined;
    const body: unknown = await response.json();
    const recorded = typeof body === 'object' && body !== null && 'updatedAt' in body;
    return (recorded && parseConsent(body)) || 'none';
  } catch {
    return undefined;
  }
}

/** SHA-256 of the banner text the student saw, recorded with the choice as proof of what was shown. */
export async function hashText(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
