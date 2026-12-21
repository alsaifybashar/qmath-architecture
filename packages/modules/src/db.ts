import pg from 'pg';
import type { Sql } from '@qmath/events';
import type { ModuleKey } from './index.js';
import { SUPABASE_ROOT_CA } from './supabase-root-ca.js';

/** Who a transaction acts for: a student (the verified token's claims) or the module itself (consumers, jobs). */
export type Actor = { kind: 'student'; claims: Readonly<Record<string, unknown>> } | { kind: 'system' };

export interface ModuleDb {
  /** Runs `fn` in one transaction as the role (`qm_<module>`) for `actor`: commit when it resolves, roll back when it throws. */
  run<T>(actor: Actor, fn: (tx: Sql) => Promise<T>): Promise<T>;
  end(): Promise<void>;
}

export interface ModuleDbOptions {
  /** The group role each transaction switches to. Defaults to `qm_<module>`; `qm_admin_consumer` is admin's narrow consumer role. */
  role?: `qm_${string}`;
  /** Defaults to `<ROLE without qm_>_DATABASE_URL`: the role's login through Supavisor transaction pooling. */
  connectionString?: string;
  pool?: Pick<pg.Pool, 'connect' | 'end'>;
}

/** Supabase hosts present a chain under Supabase's own root CA, which Node does not trust: verify against the pinned root. */
export function poolSsl(connectionString: string): { ca: string } | undefined {
  return /\.supabase\.(com|co)$/i.test(new URL(connectionString).hostname) ? { ca: SUPABASE_ROOT_CA } : undefined;
}

/**
 * Connection source for one module. The login role is a NOINHERIT member of `qm_<module>`, so every transaction
 * switches role first, then sets the request's claims or the system flag. RLS does the rest; neither set sees nothing.
 */
export function createModuleDb(module: ModuleKey, options: ModuleDbOptions = {}): ModuleDb {
  let pool = options.pool;
  const role = options.role ?? `qm_${module}`;
  const envName = `${role.slice(3).toUpperCase()}_DATABASE_URL`;
  const getPool = () => {
    if (pool) return pool;
    const connectionString = options.connectionString ?? process.env[envName];
    if (!connectionString) throw new Error(`${envName} is not set`);
    // Fail fast so callers fall back (MaintenanceChecker serves its last good value) inside the 10 s route budget.
    pool = new pg.Pool({ connectionString, ssl: poolSsl(connectionString), max: 3, connectionTimeoutMillis: 2000, statement_timeout: 4000, query_timeout: 5000 });
    return pool;
  };
  return {
    async run(actor, fn) {
      const setting =
        actor.kind === 'system'
          ? (['qm.actor', 'system'] as const)
          : (['request.jwt.claims', JSON.stringify(actor.claims)] as const);
      // Fail closed before touching the database: a student transaction always carries the caller's qm:uid.
      if (actor.kind === 'student' && typeof actor.claims['qm:uid'] !== 'string') throw new Error('student actor without qm:uid');
      const client = await getPool().connect();
      try {
        await client.query('begin');
        await client.query(`set local role ${role}`);
        await client.query('select set_config($1, $2, true)', [...setting]);
        const tx: Sql = {
          query: async <R extends object>(text: string, values?: readonly unknown[]) =>
            (await client.query(text, values ? [...values] : undefined)) as unknown as { rows: R[] },
        };
        const result = await fn(tx);
        await client.query('commit');
        return result;
      } catch (error) {
        await client.query('rollback').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async end() {
      await pool?.end();
    },
  };
}
