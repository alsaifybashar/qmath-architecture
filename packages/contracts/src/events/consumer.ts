import { z } from 'zod';
import { MAX_DETAIL_BYTES, TENANT_ID, detailSizeBytes } from './envelope.js';
import { opaqueId, timestamp, ulid } from './primitives.js';

/**
 * Consumer-side meta: any `schemaVersion >= 1` and unknown keys stripped, so an additive
 * (version-bumped) change from a newer producer does not break an older consumer (events.md §1).
 */
export const consumerEventMetaSchema = z.object({
  eventId: ulid,
  schemaVersion: z.int().min(1),
  occurredAt: timestamp,
  correlationId: opaqueId,
  causationId: opaqueId.optional(),
  producer: opaqueId.optional(),
  tenantId: z.literal(TENANT_ID),
});

/**
 * Rebuilds a producer schema with every object non-strict (unknown keys are stripped).
 * Handles only the constructs the catalogue uses; anything else is a programming error.
 */
export function relax<S extends z.ZodType>(schema: S): z.ZodType<z.infer<S>> {
  return relaxNode(schema) as z.ZodType<z.infer<S>>;
}

function relaxNode(node: z.ZodType): z.ZodType {
  const def = node.def as { type: string } & Record<string, unknown>;
  switch (def.type) {
    case 'object': {
      const shape = def['shape'] as Record<string, z.ZodType>;
      return z.object(Object.fromEntries(Object.entries(shape).map(([key, child]) => [key, relaxNode(child)])));
    }
    case 'array':
      return z.array(relaxNode(def['element'] as z.ZodType));
    case 'optional':
      return relaxNode(def['innerType'] as z.ZodType).optional();
    case 'nullable':
      return relaxNode(def['innerType'] as z.ZodType).nullable();
    case 'union':
      return z.union((def['options'] as z.ZodType[]).map(relaxNode) as [z.ZodType, z.ZodType, ...z.ZodType[]]);
    case 'record':
      return z.record(def['keyType'] as z.ZodString, relaxNode(def['valueType'] as z.ZodType));
    case 'string':
    case 'number':
    case 'int':
    case 'boolean':
    case 'enum':
    case 'literal':
      return node;
    default:
      throw new Error(`relax: unsupported zod type "${def.type}"`);
  }
}

/** The size limit applies to what was sent on the wire, so it is checked before unknown keys are stripped. */
export function consumerDetailSchema<D extends z.ZodType>(data: D) {
  return z
    .custom<unknown>((value) => detailSizeBytes(value) <= MAX_DETAIL_BYTES, {
      message: `detail exceeds ${MAX_DETAIL_BYTES} bytes`,
    })
    .pipe(z.object({ meta: consumerEventMetaSchema, data: relax(data) }));
}
