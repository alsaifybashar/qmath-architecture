import { isObj, type Obj } from './refs.js';
import { compareSchemas } from './schema.js';
import type { ContractSnapshot, Violation } from './types.js';

/** `meta.schemaVersion` is bumped by additive changes (events.md §1), so it is not part of the comparison. */
function withoutSchemaVersion(schema: unknown): unknown {
  if (!isObj(schema) || !isObj(schema['properties'])) return schema;
  const meta = schema['properties']['meta'];
  if (!isObj(meta) || !isObj(meta['properties'])) return schema;
  const { schemaVersion: _dropped, ...metaProperties } = meta['properties'] as Obj;
  return { ...schema, properties: { ...schema['properties'], meta: { ...meta, properties: metaProperties } } };
}

function inScope(base: ContractSnapshot, head: ContractSnapshot, module?: string): string[] {
  if (module === undefined) return Object.keys(base.events);
  const types = new Set<string>();
  for (const snapshot of [base, head]) {
    const roles = snapshot.matrix[module];
    for (const type of [...(roles?.publishes ?? []), ...(roles?.consumes ?? [])]) types.add(type);
  }
  return [...types].filter((type) => type in base.events);
}

const publishersOf = (snapshot: ContractSnapshot, type: string): string[] =>
  Object.entries(snapshot.matrix)
    .filter(([, roles]) => roles.publishes.includes(type))
    .map(([module]) => module);

const consumersOf = (snapshot: ContractSnapshot, type: string): string[] =>
  Object.entries(snapshot.matrix)
    .filter(([, roles]) => roles.consumes.includes(type))
    .map(([module]) => module);

/**
 * Breaking event-schema changes. Events are checked both ways: old producers must satisfy new consumers (request rules)
 * and new producers must satisfy old consumers (response rules, with enum growth counted as breaking).
 */
export function compareEvents(base: ContractSnapshot, head: ContractSnapshot, module?: string): Violation[] {
  const out: Violation[] = [];
  for (const type of inScope(base, head, module)) {
    const location = `event ${type}`;
    const headSchema = head.events[type];
    if (headSchema === undefined) {
      out.push({ kind: 'event-removed', location, message: 'detail-type removed from the catalogue' });
      continue;
    }
    const baseDocs = { '': withoutSchemaVersion(base.events[type]) };
    const headDocs = { '': withoutSchemaVersion(headSchema) };
    const seen = new Set<string>();
    for (const opts of [{ mode: 'request' }, { mode: 'response', strictEnums: true }] as const) {
      const found = compareSchemas(baseDocs, headDocs, { schema: baseDocs[''], doc: '' }, { schema: headDocs[''], doc: '' }, `${location}: detail`, opts);
      for (const violation of found) {
        const key = `${violation.kind}|${violation.location}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(violation);
      }
    }
    if (publishersOf(base, type).length > 0 && publishersOf(head, type).length === 0 && consumersOf(head, type).length > 0) {
      out.push({ kind: 'publisher-removed', location, message: `no module publishes it any more, but ${consumersOf(head, type).join(', ')} still consume it` });
    }
  }
  return out;
}
