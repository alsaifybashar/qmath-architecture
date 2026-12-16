import { redact } from '@qmath/server/obs';
import { z } from 'zod';

/** Request bodies from openapi/analytics.yaml, strict like the contract (`additionalProperties: false`). */
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const ts = z.iso.datetime({ offset: true });
const props = z.record(z.string(), z.unknown());
const id = z.string().min(1).max(64);

const clientEvent = z.strictObject({
  name: z.string().max(64),
  ts,
  category: z.enum(['essential', 'analytics', 'deviceSignals']),
  sessionId: z.string().max(64),
  courseId: id.optional(),
  lessonId: id.optional(),
  props,
  device: props.optional(),
});
const anonymousEvent = z.strictObject({ name: z.string().max(64), ts, props });

export const eventBatchSchema = z.strictObject({ events: z.array(clientEvent).min(1).max(50) });
export const anonymousBatchSchema = z.strictObject({ events: z.array(anonymousEvent).min(1).max(50) });

export type ClientEvent = z.infer<typeof clientEvent>;
export type AnonymousEvent = z.infer<typeof anonymousEvent>;

export interface Consent {
  analytics: boolean;
  deviceSignals: boolean;
}

/** A row for `analytics.events_raw`, without the pseudonym. */
export interface RawEvent {
  event_id: string;
  category: 'essential' | 'analytics' | 'deviceSignals';
  name: string;
  session_id: string | null;
  course_id: string | null;
  lesson_id: string | null;
  props: Record<string, unknown>;
  device: Record<string, unknown> | null;
  occurred_at: string;
}

export type DropReason = 'invalid' | 'oversized' | 'no_consent' | 'rate_limited';

export interface Filtered {
  rows: RawEvent[];
  dropped: Partial<Record<DropReason, number>>;
}

// The events_raw check constraints: a contract-valid event the table would refuse is dropped, not the whole batch.
const NAME = /^[A-Za-z0-9._-]{1,100}$/;
// The insert filters on the stored jsonb size too; this catches the obvious cases without a round trip.
const MAX_PROPS = 8192;
const MAX_DEVICE = 4096;

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
// Identifiers a client put in free-form fields (names, emails, tokens, free text) are redacted before storage.
const strip = (value: Record<string, unknown>) => redact(value) as Record<string, unknown>;

/**
 * Consent gate and pseudonymisation input (README §5.5, PRV-02..04). Essential events always pass; `analytics` and
 * `deviceSignals` need the matching consent, and the `device` object is kept only with device-signal consent. A user
 * without a consent record has given none. Nothing here carries the user ID: the caller adds the pseudonym.
 */
export function filterEvents(events: readonly ClientEvent[], consent: Consent | undefined, newId: () => string): Filtered {
  const rows: RawEvent[] = [];
  const dropped: Filtered['dropped'] = {};
  const drop = (reason: DropReason) => (dropped[reason] = (dropped[reason] ?? 0) + 1);
  for (const e of events) {
    const allowed =
      e.category === 'essential' ||
      (e.category === 'analytics' && consent?.analytics === true) ||
      (e.category === 'deviceSignals' && consent?.deviceSignals === true);
    if (!allowed) {
      drop('no_consent');
      continue;
    }
    if (!NAME.test(e.name) || [e.courseId, e.lessonId].some((v) => v !== undefined && !ULID.test(v))) {
      drop('invalid');
      continue;
    }
    const device = consent?.deviceSignals === true && e.device ? strip(e.device) : null;
    const props = strip(e.props);
    if (size(props) > MAX_PROPS || (device !== null && size(device) > MAX_DEVICE)) {
      drop('oversized');
      continue;
    }
    rows.push({
      event_id: newId(),
      category: e.category,
      name: e.name,
      session_id: e.sessionId,
      course_id: e.courseId ?? null,
      lesson_id: e.lessonId ?? null,
      props,
      device,
      occurred_at: e.ts,
    });
  }
  return { rows, dropped };
}

/**
 * Anonymous beacon events (api.md §4.5, ADR-0040): essential only, no session and no device. The `release` prop is
 * returned for the log and never stored.
 */
export function filterAnonymous(events: readonly AnonymousEvent[], newId: () => string): Filtered & { releases: string[] } {
  const rows: RawEvent[] = [];
  const dropped: Filtered['dropped'] = {};
  const releases = new Set<string>();
  for (const e of events) {
    const { release, ...rest } = e.props;
    if (typeof release === 'string') releases.add(release.slice(0, 64));
    const props = strip(rest);
    if (!NAME.test(e.name) || size(props) > MAX_PROPS) {
      const reason = NAME.test(e.name) ? 'oversized' : 'invalid';
      dropped[reason] = (dropped[reason] ?? 0) + 1;
      continue;
    }
    rows.push({
      event_id: newId(),
      category: 'essential',
      name: e.name,
      session_id: null,
      course_id: null,
      lesson_id: null,
      props,
      device: null,
      occurred_at: e.ts,
    });
  }
  return { rows, dropped, releases: [...releases] };
}
