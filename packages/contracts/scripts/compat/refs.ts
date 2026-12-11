import type { Docs, Node } from './types.js';

export type Obj = Record<string, unknown>;

export function isObj(value: unknown): value is Obj {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unescapePointer(segment: string): string {
  return decodeURIComponent(segment).replaceAll('~1', '/').replaceAll('~0', '~');
}

/** Resolves `$ref` chains. `key` identifies the final target so recursive schemas can be detected. */
export function deref(docs: Docs, node: Node): { node: Node; key: string | null } {
  let current = node;
  let key: string | null = null;
  for (let hops = 0; hops < 50; hops += 1) {
    const ref = isObj(current.schema) ? current.schema['$ref'] : undefined;
    if (typeof ref !== 'string') return { node: current, key };
    const hash = ref.indexOf('#');
    const file = (hash === -1 ? ref : ref.slice(0, hash)).replace(/^\.\//, '');
    const pointer = hash === -1 ? '' : ref.slice(hash + 1);
    const doc = file === '' ? current.doc : file;
    if (!(doc in docs)) throw new Error(`unresolved $ref "${ref}" (document "${doc}" not found)`);
    let target: unknown = docs[doc];
    for (const segment of pointer.split('/').filter((part) => part !== '')) {
      target = isObj(target) || Array.isArray(target) ? (target as Obj)[unescapePointer(segment)] : undefined;
    }
    if (target === undefined) throw new Error(`unresolved $ref "${ref}" in "${current.doc}"`);
    current = { schema: target, doc };
    key = `${doc}#${pointer}`;
  }
  throw new Error('$ref chain too long');
}
