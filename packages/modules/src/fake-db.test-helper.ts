import type { Sql } from '@qmath/events';
import type { Actor, ModuleDb } from './db.js';

/** A ModuleDb whose queries answer from `respond`; records each query with the actor it ran as. */
export function fakeDb(respond: (text: string, values: readonly unknown[]) => unknown[] | Error = () => []) {
  const calls: { actor: Actor; text: string; values: readonly unknown[] }[] = [];
  const db: ModuleDb = {
    run: async (actor, fn) => {
      const tx: Sql = {
        query: async <R extends object>(text: string, values: readonly unknown[] = []) => {
          calls.push({ actor, text, values });
          const rows = respond(text, values);
          if (rows instanceof Error) throw rows;
          return { rows: rows as R[] };
        },
      };
      return fn(tx);
    },
    end: async () => undefined,
  };
  return { db, calls };
}
