import type { z } from 'zod';
import { adminAndPlatformEvents } from './schemas/admin.js';
import { billingEvents } from './schemas/billing.js';
import { contentEvents } from './schemas/content.js';
import { engagementEvents } from './schemas/engagement.js';
import { examsEvents } from './schemas/exams.js';
import { profileEvents } from './schemas/profile.js';
import { tutorEvents } from './schemas/tutor.js';
import { SCHEMA_VERSION } from './envelope.js';
import { eventSource, type EventSource } from './modules.js';

/** Every detail-type in events.md §4, keyed by detail-type. */
export const eventCatalogue = {
  ...profileEvents,
  ...contentEvents,
  ...examsEvents,
  ...tutorEvents,
  ...engagementEvents,
  ...billingEvents,
  ...adminAndPlatformEvents,
} as const;

export type EventCatalogue = typeof eventCatalogue;
export type DetailType = keyof EventCatalogue;

export const DETAIL_TYPES = Object.keys(eventCatalogue) as readonly DetailType[];

export type EventData<K extends DetailType> = z.infer<EventCatalogue[K]['data']>;

/** The event `detail` payload `{ meta, data }`. */
export type EventDetail<K extends DetailType> = z.infer<EventCatalogue[K]['detail']>;

export function isDetailType(value: string): value is DetailType {
  return Object.hasOwn(eventCatalogue, value);
}

/** Event `source` values allowed for a detail-type. */
export function eventSourcesOf(detailType: DetailType): readonly EventSource[] {
  return eventCatalogue[detailType].sources.map(eventSource);
}

/** Strict validation for publishers: rejects unknown fields and a `schemaVersion` of 0 or above the current one. */
export function parseEventDetail<K extends DetailType>(detailType: K, input: unknown): z.ZodSafeParseResult<EventDetail<K>> {
  // SQL emitters in already-merged migrations still write schemaVersion 1; the shape is what is checked here.
  const meta = (input as { meta?: { schemaVersion?: unknown } } | null)?.meta;
  const older = Number.isInteger(meta?.schemaVersion) && (meta?.schemaVersion as number) >= 1 && (meta?.schemaVersion as number) < SCHEMA_VERSION;
  const checked = older ? { ...(input as object), meta: { ...meta, schemaVersion: SCHEMA_VERSION } } : input;
  const result = eventCatalogue[detailType].detail.safeParse(checked) as z.ZodSafeParseResult<EventDetail<K>>;
  if (older && result.success) result.data.meta.schemaVersion = meta?.schemaVersion as typeof SCHEMA_VERSION;
  return result;
}

/**
 * Validation for consumers (events.md §1): additive producer changes must not break deployed consumers, so
 * `schemaVersion >= 1` is accepted and unknown fields are stripped. Required fields, ULID ids and the 8 KB limit still apply.
 */
export function parseEventDetailForConsumer<K extends DetailType>(
  detailType: K,
  input: unknown,
): z.ZodSafeParseResult<EventDetail<K>> {
  return eventCatalogue[detailType].consumerDetail.safeParse(input) as z.ZodSafeParseResult<EventDetail<K>>;
}
