import { allows, type Category, type Consent } from '../features/consent/consent';

export interface TrackedEvent {
  name: string;
  ts: string;
  category: Category;
  sessionId: string;
  props: Record<string, unknown>;
  courseId?: string;
  lessonId?: string;
  device?: Record<string, unknown>;
}

export const EVENTS_PATH = '/api/analytics/v1/events';
const MAX_BATCH = 50;
// The route's 64 KB limit, with room for the envelope.
const MAX_BYTES = 60_000;
const MAX_QUEUE = 500;

export interface TrackerDeps {
  consent: () => Consent | undefined;
  /** Resolves true when the batch was taken (or refused for good), false to retry once. */
  send: (body: string, idempotencyKey: string) => Promise<boolean>;
  /** Called once, for the first allowed analytics or device event, so no session ID is stored before consent. */
  sessionId: () => string;
  now?: () => Date;
}

/**
 * The analytics client (README §5.5): events wait in memory and leave in batches of at most 50. Nothing that needs
 * consent is queued without it, and a withdrawal (`applyConsent`) drops queued events of that category before the next
 * send. Every entry point swallows its errors: tracking never throws into the UI (FR-ANL-01).
 */
export function createTracker(deps: TrackerDeps) {
  let queue: TrackedEvent[] = [];
  const now = deps.now ?? (() => new Date());
  // Cached, so a tab with blocked storage keeps one ID. Essential events need no consent, so they carry a page-only ID
  // that is never stored (the contract requires one).
  let sid: string | undefined;
  let pageId: string | undefined;

  function applyConsent(): void {
    const consent = deps.consent();
    queue = queue.filter((e) => allows(consent, e.category));
  }

  function track(name: string, category: Category, props: Record<string, unknown> = {}, extra: Pick<TrackedEvent, 'courseId' | 'lessonId' | 'device'> = {}): void {
    try {
      if (!allows(deps.consent(), category)) return;
      // shortcut: past 500 queued events the oldest are dropped; raise if one page ever produces more between flushes.
      if (queue.length >= MAX_QUEUE) queue.shift();
      queue.push({ name, ts: now().toISOString(), category, sessionId: category === 'essential' ? (pageId ??= crypto.randomUUID()) : (sid ??= deps.sessionId()), props, ...extra });
    } catch {
      // Never into the UI.
    }
  }

  async function flush(): Promise<void> {
    try {
      applyConsent();
      while (queue.length > 0) {
        const batch = queue.splice(0, MAX_BATCH);
        const body = JSON.stringify({ events: batch });
        if (new TextEncoder().encode(body).length > MAX_BYTES) continue;
        // One key per batch, so a retry after a lost response is not stored twice.
        const key = crypto.randomUUID();
        if (!(await deps.send(body, key))) await deps.send(body, key);
      }
    } catch {
      // Dropped: analytics is best effort.
    }
  }

  return { track, flush, applyConsent, size: () => queue.length };
}

/** `fetch(keepalive)` so a batch sent as the page hides still arrives. 4xx (signed out, invalid) is final; network or 5xx retries once. */
export async function sendBatch(body: string, idempotencyKey: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetchImpl(EVENTS_PATH, {
      method: 'POST',
      keepalive: true,
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json', 'idempotency-key': idempotencyKey },
      body,
    });
    return response.status < 500;
  } catch {
    return false;
  }
}
