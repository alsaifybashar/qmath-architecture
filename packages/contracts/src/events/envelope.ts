import { z } from 'zod';
import { opaqueId, timestamp, ulid } from './primitives.js';

export const SCHEMA_VERSION = 1 as const;
export const TENANT_ID = 'b2c' as const;
/** events.md §1: `detail` must stay at or below 8 KB. */
export const MAX_DETAIL_BYTES = 8 * 1024;

export const eventMetaSchema = z.strictObject({
  eventId: ulid,
  schemaVersion: z.literal(SCHEMA_VERSION),
  occurredAt: timestamp,
  correlationId: opaqueId,
  causationId: opaqueId.optional(),
  producer: opaqueId.optional(),
  tenantId: z.literal(TENANT_ID),
});

export type EventMeta = z.infer<typeof eventMetaSchema>;

const encoder = new TextEncoder();

export function detailSizeBytes(detail: unknown): number {
  return encoder.encode(JSON.stringify(detail)).length;
}

/** The EventBridge `detail` object: `{ meta, data }`, strict at both levels. */
export function eventDetailSchema<D extends z.ZodType>(data: D) {
  return z.strictObject({ meta: eventMetaSchema, data }).refine((detail) => detailSizeBytes(detail) <= MAX_DETAIL_BYTES, {
    message: `detail exceeds ${MAX_DETAIL_BYTES} bytes`,
  });
}
