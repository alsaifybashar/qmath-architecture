import type { Sql } from '@qmath/events';
import pg from 'pg';
import { createModuleDb, type ModuleDb } from '../../../src/db.js';

/**
 * A `ModuleDb` for `qm_content` whose transactions are savepoints inside one outer transaction on a single owner
 * connection. Everything the module writes goes away on `rollback()`, so the shared local database is left as it was.
 * `owner` runs fixtures and assertions as the table owner.
 * shortcut: a copy of the ADM-07 helper (PR #116, test/integration/admin/rolled-back-db.ts); move both to a shared test helper once one path owns it.
 */
export async function rolledBackContentDb(url: string): Promise<{ db: ModuleDb; owner: pg.Client; rollback: () => Promise<void> }> {
  const owner = new pg.Client({ connectionString: url });
  await owner.connect();
  await owner.query('begin');
  let depth = 0;
  const cleanup = async () => {
    await owner.query('reset role');
    await owner.query("select set_config('request.jwt.claims', '', true), set_config('qm.actor', '', true)");
  };
  const client = {
    async query(text: string, values?: unknown[]) {
      if (text === 'begin') return owner.query(`savepoint s${++depth}`);
      if (text === 'commit') {
        const r = await owner.query(`release savepoint s${depth--}`);
        await cleanup();
        return r;
      }
      if (text === 'rollback') {
        const r = await owner.query(`rollback to savepoint s${depth}`);
        await owner.query(`release savepoint s${depth--}`);
        await cleanup();
        return r;
      }
      return owner.query(text, values);
    },
    release() {},
  };
  const db = withoutPublisherLock(createModuleDb('content', { pool: { connect: async () => client as never, end: async () => undefined } }));
  return {
    db,
    owner,
    rollback: async () => {
      await owner.query('rollback');
      await owner.end();
    },
  };
}

/**
 * The publisher's one-runner lock is a transaction lock, so a rolled-back test would hold it until it ends and parallel
 * suites' publishers would answer `busy`. A rolled-back test's jobs are invisible to the others, so its publisher runs unlocked.
 */
export const withoutPublisherLock = (db: ModuleDb): ModuleDb => ({
  ...db,
  run: (actor, fn) =>
    db.run(actor, (tx) =>
      fn({ query: (text: string, values?: readonly unknown[]) => (text.includes("'content-publisher'") ? tx.query('select true as ok') : tx.query(text, values)) } as Sql),
    ),
});
