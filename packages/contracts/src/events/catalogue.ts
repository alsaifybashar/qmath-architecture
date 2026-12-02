import type { z } from 'zod';
import { adminAndPlatformEvents } from './schemas/admin.js';
import { billingEvents } from './schemas/billing.js';
import { contentEvents } from './schemas/content.js';
import { engagementEvents } from './schemas/engagement.js';
import { examsEvents } from './schemas/exams.js';
import { profileEvents } from './schemas/profile.js';
import { tutorEvents } from './schemas/tutor.js';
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

/** The EventBridge `detail` payload `{ meta, data }`. */
export type EventDetail<K extends DetailType> = z.infer<EventCatalogue[K]['detail']>;

export function isDetailType(value: string): value is DetailType {
  return Object.hasOwn(eventCatalogue, value);
}

/** EventBridge `source` values allowed for a detail-type. */
export function eventSourcesOf(detailType: DetailType): readonly EventSource[] {
  return eventCatalogue[detailType].sources.map(eventSource);
}

/** Strict validation for publishers: rejects unknown fields and any `schemaVersion` other than the current one. */
export function parseEventDetail<K extends DetailType>(detailType: K, input: unknown): z.ZodSafeParseResult<EventDetail<K>> {
  return eventCatalogue[detailType].detail.safeParse(input) as z.ZodSafeParseResult<EventDetail<K>>;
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
