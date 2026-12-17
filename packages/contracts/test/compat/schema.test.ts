import { describe, expect, it } from 'vitest';
import { kinds, schemaDiff } from './helpers.js';

const base = {
  type: 'object',
  properties: {
    id: { type: 'string', maxLength: 64 },
    score: { type: 'integer' },
    status: { type: 'string', enum: ['open', 'closed'] },
    note: { type: 'string' },
  },
  required: ['id', 'score'],
};

const withProps = (props: Record<string, unknown>, required: string[] = ['id', 'score']) => ({
  ...base,
  properties: { ...base.properties, ...props },
  required,
});

const request = { mode: 'request' } as const;
const response = { mode: 'response' } as const;

describe('breaking schema changes', () => {
  it('rejects a removed property in both directions', () => {
    const { note: _note, ...rest } = base.properties;
    const head = { ...base, properties: rest };
    expect(kinds(schemaDiff(base, head, request))).toEqual(['property-removed']);
    expect(kinds(schemaDiff(base, head, response))).toEqual(['property-removed']);
  });

  it('rejects a new required property when requests are checked', () => {
    expect(kinds(schemaDiff(base, withProps({ extra: { type: 'string' } }, ['id', 'score', 'extra']), request))).toEqual(['required-property-added']);
  });

  it('rejects an optional property becoming required in requests', () => {
    expect(kinds(schemaDiff(base, withProps({}, ['id', 'score', 'note']), request))).toEqual(['property-now-required']);
  });

  it('rejects a required property becoming optional in responses', () => {
    expect(kinds(schemaDiff(base, withProps({}, ['id']), response))).toEqual(['property-now-optional']);
  });

  it('rejects a changed type, also inside nested objects and arrays', () => {
    const nested = (item: unknown) => ({ type: 'object', properties: { list: { type: 'array', items: item } } });
    expect(kinds(schemaDiff(base, withProps({ score: { type: 'string' } }), request))).toEqual(['type-changed']);
    expect(kinds(schemaDiff(nested({ type: 'object', properties: { n: { type: 'integer' } } }), nested({ type: 'object', properties: { n: { type: 'string' } } }), response))).toEqual(['type-changed']);
  });

  it('rejects a removed enum value in requests and an added one in strict responses', () => {
    const narrower = withProps({ status: { type: 'string', enum: ['open'] } });
    const wider = withProps({ status: { type: 'string', enum: ['open', 'closed', 'stale'] } });
    expect(kinds(schemaDiff(base, narrower, request))).toEqual(['enum-value-removed']);
    expect(kinds(schemaDiff(base, wider, { mode: 'response', strictEnums: true }))).toEqual(['enum-value-added']);
  });

  it('rejects tightened constraints in requests', () => {
    const shorter = withProps({ id: { type: 'string', maxLength: 32 } });
    const bounded = withProps({ score: { type: 'integer', minimum: 0 } });
    expect(kinds(schemaDiff(base, shorter, request))).toEqual(['constraint-tightened']);
    expect(kinds(schemaDiff(base, bounded, request))).toEqual(['constraint-tightened']);
  });

  it('rejects a value a nullable response may now produce, but not a request that also accepts null', () => {
    const nullable = withProps({ note: { anyOf: [{ type: 'string' }, { type: 'null' }] } });
    expect(kinds(schemaDiff(base, nullable, response))).toEqual(['type-changed']);
    expect(schemaDiff(base, nullable, request)).toEqual([]);
  });

  it('follows $ref and allOf into the schema they point at', () => {
    const docs = (score: string) => ({ type: 'object', allOf: [{ $ref: '#/$defs/part' }], $defs: { part: { properties: { score: { type: score } }, required: ['score'] } } });
    expect(kinds(schemaDiff(docs('integer'), docs('string'), request))).toEqual(['type-changed']);
  });
});

describe('compatible schema changes', () => {
  it('accepts new optional properties, descriptions and loosened constraints', () => {
    const head = withProps({ extra: { type: 'string' }, id: { type: 'string', maxLength: 128, description: 'now documented' } });
    expect(schemaDiff(base, head, request)).toEqual([]);
    expect(schemaDiff(base, head, response)).toEqual([]);
  });

  it('accepts a new required property in responses and enum growth outside strict mode', () => {
    const head = withProps({ extra: { type: 'string' }, status: { type: 'string', enum: ['open', 'closed', 'stale'] } }, ['id', 'score', 'extra']);
    expect(schemaDiff(base, head, response)).toEqual([]);
  });

  it('accepts widening integer to number in requests and optional to required in responses', () => {
    expect(schemaDiff(base, withProps({ score: { type: 'number' } }), request)).toEqual([]);
    expect(schemaDiff(base, withProps({}, ['id', 'score', 'note']), response)).toEqual([]);
  });

  it('terminates on recursive schemas', () => {
    const tree = { $ref: '#/$defs/node', $defs: { node: { type: 'object', properties: { child: { $ref: '#/$defs/node' } } } } };
    expect(schemaDiff(tree, tree, request)).toEqual([]);
  });
});

describe('retiring deprecated schema parts (api.md §2.6, pre-launch)', () => {
  it('accepts removing a property the base marks deprecated', () => {
    const marked = withProps({ note: { type: 'string', deprecated: true } });
    const { note: _note, ...rest } = base.properties;
    const head = { ...base, properties: rest };
    expect(schemaDiff(marked, head, { ...request, allowDeprecatedRemoval: true })).toEqual([]);
    expect(schemaDiff(marked, head, { ...response, allowDeprecatedRemoval: true })).toEqual([]);
    expect(kinds(schemaDiff(marked, head, request))).toEqual(['property-removed']);
  });

  it('accepts removing an enum value the base lists in x-deprecated-values, but no other value', () => {
    const marked = withProps({ status: { type: 'string', enum: ['open', 'closed'], 'x-deprecated-values': ['closed'] } });
    const allow = { ...request, allowDeprecatedRemoval: true };
    expect(schemaDiff(marked, withProps({ status: { type: 'string', enum: ['open'] } }), allow)).toEqual([]);
    expect(kinds(schemaDiff(marked, withProps({ status: { type: 'string', enum: ['closed'] } }), allow))).toEqual(['enum-value-removed']);
  });
});
