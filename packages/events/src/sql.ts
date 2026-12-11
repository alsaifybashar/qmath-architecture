import { MODULES, type Module } from '@qmath/contracts/events';

/** The subset of a `pg` client this package needs: `query(text, values)` resolving to `{ rows }`. */
export interface Sql {
  query<R extends object = Record<string, unknown>>(text: string, values?: readonly unknown[]): Promise<{ rows: R[] }>;
}

/** A connection source that can also run `fn` in one transaction: commit when it resolves, roll back when it throws. */
export interface Database extends Sql {
  transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
}

/** Quoted schema identifier for a module. Only the eleven module names are accepted, so it is safe to interpolate. */
export function moduleSchema(module: Module): string {
  if (!(MODULES as readonly string[]).includes(module)) throw new Error(`unknown module "${String(module)}"`);
  return `"${module}"`;
}
