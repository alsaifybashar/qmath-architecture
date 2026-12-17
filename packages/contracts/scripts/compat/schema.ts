import { deref, isObj, type Obj } from './refs.js';
import type { Docs, Node, Violation, ViolationKind } from './types.js';

/**
 * `request`: the head schema must still accept everything the base schema accepted (what clients send).
 * `response`: the head schema must only produce what the base schema produced (what clients read).
 */
export type Mode = 'request' | 'response';

export interface SchemaOptions {
  readonly mode: Mode;
  /** Report values added to an enum. Events need it because consumers validate enums strictly. */
  readonly strictEnums?: boolean;
  /** api.md §2.6 pre-launch rule, OpenAPI only: a property marked `deprecated` or an enum value in `x-deprecated-values` may go. */
  readonly allowDeprecatedRemoval?: boolean;
}

interface Ctx {
  readonly base: Docs;
  readonly head: Docs;
  readonly opts: SchemaOptions;
  readonly seen: Set<string>;
}

interface Norm {
  types: string[] | null;
  values: unknown[] | null;
  props: Map<string, Node>;
  required: Set<string>;
  items: Node | null;
  additional: Node | false | null;
  variants: Node[] | null;
  constraints: Obj;
  /** Enum values the base lists in `x-deprecated-values`; api.md §2.6 lets them go. */
  deprecatedValues: unknown[];
}

const LOWER_BOUNDS = ['minimum', 'exclusiveMinimum', 'minLength', 'minItems', 'minProperties'];
const UPPER_BOUNDS = ['maximum', 'exclusiveMaximum', 'maxLength', 'maxItems', 'maxProperties'];
const EXACT_CONSTRAINTS = ['pattern', 'format'];

function merge(into: Norm, from: Norm): void {
  into.types = from.types ?? into.types;
  into.values = from.values ?? into.values;
  for (const [key, node] of from.props) into.props.set(key, node);
  for (const key of from.required) into.required.add(key);
  into.items = from.items ?? into.items;
  into.additional = from.additional ?? into.additional;
  into.variants = from.variants ?? into.variants;
  Object.assign(into.constraints, from.constraints);
  into.deprecatedValues.push(...from.deprecatedValues);
}

function normalize(docs: Docs, node: Node): Norm {
  const resolved = deref(docs, node).node;
  const s: Obj = isObj(resolved.schema) ? resolved.schema : {};
  const doc = resolved.doc;
  const out: Norm = {
    types: null,
    values: null,
    props: new Map(),
    required: new Set(),
    items: null,
    additional: null,
    variants: null,
    constraints: {},
    deprecatedValues: Array.isArray(s['x-deprecated-values']) ? s['x-deprecated-values'] : [],
  };
  if (Array.isArray(s['allOf'])) for (const part of s['allOf']) merge(out, normalize(docs, { schema: part, doc }));
  if (typeof s['type'] === 'string') out.types = [s['type']];
  else if (Array.isArray(s['type'])) out.types = s['type'].map(String);
  if (s['nullable'] === true && out.types && !out.types.includes('null')) out.types = [...out.types, 'null'];
  if ('const' in s) out.values = [s['const']];
  else if (Array.isArray(s['enum'])) out.values = s['enum'];
  if (isObj(s['properties'])) for (const [key, schema] of Object.entries(s['properties'])) out.props.set(key, { schema, doc });
  if (Array.isArray(s['required'])) for (const key of s['required']) out.required.add(String(key));
  if (isObj(s['items'])) out.items = { schema: s['items'], doc };
  if (s['additionalProperties'] === false) out.additional = false;
  else if (isObj(s['additionalProperties'])) out.additional = { schema: s['additionalProperties'], doc };
  const variants = Array.isArray(s['anyOf']) ? s['anyOf'] : Array.isArray(s['oneOf']) ? s['oneOf'] : null;
  if (variants) out.variants = variants.map((schema) => ({ schema, doc }));
  for (const key of [...LOWER_BOUNDS, ...UPPER_BOUNDS, ...EXACT_CONSTRAINTS]) {
    if (s[key] !== undefined) out.constraints[key] = s[key];
  }
  return out;
}

const show = (value: unknown): string => JSON.stringify(value);

const isDeprecated = (node: Node): boolean => isObj(node.schema) && node.schema['deprecated'] === true;

function typesAccept(accepting: string[] | null, offered: string[] | null): boolean {
  if (accepting === null) return true;
  if (offered === null) return false;
  return offered.every((t) => accepting.includes(t) || (t === 'integer' && accepting.includes('number')));
}

function add(out: Violation[], kind: ViolationKind, location: string, message: string): void {
  out.push({ kind, location, message });
}

function compare(ctx: Ctx, b: Node, h: Node, loc: string, out: Violation[]): void {
  const rb = deref(ctx.base, b);
  const rh = deref(ctx.head, h);
  if (rb.key !== null && rh.key !== null) {
    const pair = `${rb.key}|${rh.key}`;
    if (ctx.seen.has(pair)) return;
    ctx.seen.add(pair);
  }
  const nb = normalize(ctx.base, rb.node);
  const nh = normalize(ctx.head, rh.node);
  const request = ctx.opts.mode === 'request';

  if (nb.variants || nh.variants) {
    const bv = nb.variants ?? [rb.node];
    const hv = nh.variants ?? [rh.node];
    const matches = (base: Node, head: Node): boolean => {
      const sub: Violation[] = [];
      compare({ ...ctx, seen: new Set(ctx.seen) }, base, head, loc, sub);
      return sub.length === 0;
    };
    const lost = request ? bv.filter((v) => !hv.some((c) => matches(v, c))) : hv.filter((v) => !bv.some((c) => matches(c, v)));
    if (lost.length > 0) {
      add(out, 'type-changed', loc, `${lost.length} union variant(s) ${request ? 'are no longer accepted' : 'are new'}`);
    }
    return;
  }

  const [accepting, offered] = request ? [nh.types, nb.types] : [nb.types, nh.types];
  if (!typesAccept(accepting, offered)) {
    add(out, 'type-changed', loc, `type changed from ${show(nb.types)} to ${show(nh.types)}`);
    return;
  }

  compareValues(ctx, nb, nh, loc, out);

  for (const [key, baseProp] of nb.props) {
    const headProp = nh.props.get(key);
    if (headProp) compare(ctx, baseProp, headProp, `${loc}.${key}`, out);
    else if (!(ctx.opts.allowDeprecatedRemoval && isDeprecated(baseProp))) add(out, 'property-removed', `${loc}.${key}`, 'property removed');
  }
  if (request) {
    for (const key of nh.required) {
      if (nb.required.has(key)) continue;
      if (nb.props.has(key)) add(out, 'property-now-required', `${loc}.${key}`, 'optional property is now required');
      else add(out, 'required-property-added', `${loc}.${key}`, 'new required property');
    }
    if (nh.additional === false && nb.additional !== false) {
      add(out, 'constraint-tightened', loc, 'additional properties are no longer allowed');
    }
  } else {
    for (const key of nb.required) {
      if (!nh.required.has(key) && nh.props.has(key)) add(out, 'property-now-optional', `${loc}.${key}`, 'required property is now optional');
    }
  }
  if (nb.additional && nh.additional) compare(ctx, nb.additional, nh.additional, `${loc}.{}`, out);
  if (nb.items && nh.items) compare(ctx, nb.items, nh.items, `${loc}[]`, out);
  if (request) compareConstraints(nb, nh, loc, out);
}

function compareValues(ctx: Ctx, nb: Norm, nh: Norm, loc: string, out: Violation[]): void {
  if (ctx.opts.mode === 'request') {
    if (nb.values && nh.values) {
      const kept = new Set(nh.values.map(show));
      for (const value of nb.values) {
        if (!kept.has(show(value)) && !(ctx.opts.allowDeprecatedRemoval && nb.deprecatedValues.some((d) => show(d) === show(value)))) add(out, 'enum-value-removed', loc, `value ${show(value)} is no longer accepted`);
      }
    } else if (!nb.values && nh.values) {
      add(out, 'constraint-tightened', loc, 'values are now restricted to an enum');
    }
    return;
  }
  if (!ctx.opts.strictEnums || !nb.values) return;
  if (!nh.values) {
    add(out, 'enum-value-added', loc, 'values are no longer restricted to an enum');
    return;
  }
  const known = new Set(nb.values.map(show));
  for (const value of nh.values) {
    if (!known.has(show(value))) add(out, 'enum-value-added', loc, `new value ${show(value)}`);
  }
}

function compareConstraints(nb: Norm, nh: Norm, loc: string, out: Violation[]): void {
  const check = (keys: string[], tighter: (head: number, base: number) => boolean): void => {
    for (const key of keys) {
      const bv = nb.constraints[key];
      const hv = nh.constraints[key];
      if (typeof hv !== 'number') continue;
      if (typeof bv !== 'number' || tighter(hv, bv)) {
        add(out, 'constraint-tightened', loc, `${key} ${typeof bv === 'number' ? `changed from ${bv} to ${hv}` : `added (${hv})`}`);
      }
    }
  };
  check(LOWER_BOUNDS, (head, base) => head > base);
  check(UPPER_BOUNDS, (head, base) => head < base);
  for (const key of EXACT_CONSTRAINTS) {
    const hv = nh.constraints[key];
    if (hv !== undefined && hv !== nb.constraints[key]) {
      add(out, 'constraint-tightened', loc, `${key} ${nb.constraints[key] === undefined ? 'added' : 'changed'} (${show(hv)})`);
    }
  }
}

export function compareSchemas(base: Docs, head: Docs, b: Node, h: Node, location: string, opts: SchemaOptions): Violation[] {
  const out: Violation[] = [];
  compare({ base, head, opts, seen: new Set() }, b, h, location, out);
  return out;
}
