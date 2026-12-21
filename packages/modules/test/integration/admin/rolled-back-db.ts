import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import pg from 'pg';
import { parse } from 'yaml';
import { createModuleDb, type ModuleDb } from '../../../src/db.js';
import type { ModuleKey } from '../../../src/index.js';

/**
 * A `ModuleDb` for `qm_admin` whose transactions are savepoints inside one outer transaction on a single owner
 * connection. Everything the routes write, including the append-only audit log, goes away on `rollback()`, so the
 * shared local database is left as it was. `owner` runs fixtures and assertions as the table owner.
 */
export async function rolledBackAdminDb(
  url: string,
): Promise<{
  db: ModuleDb;
  dbFor: (module: ModuleKey, role?: `qm_${string}`) => ModuleDb;
  owner: pg.Client;
  rollback: () => Promise<void>;
}> {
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
  // Another module's role on the same connection, for flows that cross a port (savepoints keep them in one rollback).
  const dbFor = (module: ModuleKey, role?: `qm_${string}`) =>
    createModuleDb(module, { ...(role === undefined ? {} : { role }), pool: { connect: async () => client as never, end: async () => undefined } });
  return {
    db: dbFor('admin'),
    dbFor,
    owner,
    rollback: async () => {
      await owner.query('rollback');
      await owner.end();
    },
  };
}

const dir = fileURLToPath(new URL('../../../../contracts/openapi/', import.meta.url));
const ajv = new Ajv2020.default({ strict: false, allErrors: true });
(addFormats as unknown as { default: (a: unknown) => void }).default(ajv);
for (const file of ['shared.yaml', 'admin.yaml']) {
  ajv.addSchema({ ...(parse(readFileSync(dir + file, 'utf8')) as object), $id: `https://qmath.test/openapi/${file}` });
}

/** Validates `value` against a component schema of `admin.yaml`. */
export function contractErrors(schema: string, value: unknown): string[] {
  const validate = ajv.getSchema(`https://qmath.test/openapi/admin.yaml#/components/schemas/${schema}`);
  if (!validate) throw new Error(`no schema ${schema}`);
  return validate(value) ? [] : (validate.errors ?? []).map((e) => `${e.instancePath} ${e.message ?? ''}`);
}
