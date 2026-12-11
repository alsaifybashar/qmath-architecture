import type { ContractSnapshot, Docs, Node, Violation } from '../../scripts/compat/types.js';
import { compareSchemas, type SchemaOptions } from '../../scripts/compat/schema.js';

export const clone = <T>(value: T): T => structuredClone(value);

export function schemaDiff(base: unknown, head: unknown, opts: SchemaOptions): Violation[] {
  const b: Docs = { '': base };
  const h: Docs = { '': head };
  return compareSchemas(b, h, { schema: base, doc: '' } satisfies Node, { schema: head, doc: '' }, 'x', opts);
}

export const kinds = (violations: readonly Violation[]): string[] => violations.map((v) => v.kind);

export function snapshot(parts: Partial<ContractSnapshot> = {}): ContractSnapshot {
  return { events: {}, matrix: {}, openapi: {}, ...parts };
}

/** A minimal event `detail` JSON Schema, shaped like the Zod export. */
export function eventSchema(data: Record<string, unknown>): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      meta: {
        type: 'object',
        properties: { eventId: { type: 'string' }, schemaVersion: { type: 'integer', const: 1 } },
        required: ['eventId', 'schemaVersion'],
        additionalProperties: false,
      },
      data: { type: 'object', additionalProperties: false, ...data },
    },
    required: ['meta', 'data'],
    additionalProperties: false,
  };
}

export const operation = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  operationId: 'op',
  responses: { '200': { description: 'ok', content: { 'application/json': { schema: { $ref: '#/components/schemas/Thing' } } } } },
  ...extra,
});

/** One module document with `servers` and a `Thing` schema, so routes are `/api/<module>/v1/...`. */
export function apiDoc(module: string, paths: Record<string, unknown>, thing: Record<string, unknown> = { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] }): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    servers: [{ url: `/api/${module}` }],
    security: [{ studentJwt: [] }],
    paths,
    components: { schemas: { Thing: thing } },
  };
}
