import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { signConsumerToken } from '@qmath/events';
import pg from 'pg';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const webEnvFile = `${root}apps/web/.env.local`;

/** The eleven modules (backlog/modules.yaml); each has a consumer route. */
export const MODULES = [
  'profile', 'content', 'exams', 'tutor', 'analytics', 'adaptive', 'planner', 'notifications', 'gamification', 'billing', 'admin',
] as const;

/** False where `pnpm dev:setup` never ran, as in CI: there a bare `playwright test` skips the suites. */
export const hasLocalStack = existsSync(webEnvFile);

/** The student app `pnpm dev start` serves. Fixed: the database, Auth and the consumer secret all come from the local stack. */
export const WEB_URL = 'http://127.0.0.1:3000';

/** Settings that make the local app call a hosted service (AWS, Resend, Stripe, Sentry). The suites refuse to run with them. */
const HOSTED = ['AWS_ROLE_ARN', 'RESEND_API_KEY', 'STRIPE_SECRET_KEY', 'SENTRY_DSN'];
const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);

/** The admin console, started next to the student app. */
export const ADMIN_URL = 'http://127.0.0.1:3001';

/** Whether the student app answers. `pnpm affected` runs the suites too, usually without the apps. */
export const webIsUp = () => fetch(`${WEB_URL}/api/profile/v1/health`).then((res) => res.ok, () => false);
export const adminIsUp = () => fetch(`${ADMIN_URL}/sign-in`).then((res) => res.ok, () => false);

/** For `toPass` and `expect.poll`: events move through the outbox and the queues within seconds once something drains them. */
export const SETTLE = { timeout: 120_000, intervals: [500, 1_000, 2_000] };

export interface Stack {
  /** `apps/web/.env.local`, written by `pnpm dev:setup`. */
  web: Record<string, string | undefined>;
  apiUrl: string;
  anonKey: string;
  /** Local only, like scripts/dev/setup.sh: creates confirmed synthetic users without sending mail. */
  serviceRoleKey: string;
  /** As the database owner, the way pg_cron runs jobs. */
  sql<T>(text: string, values?: unknown[]): Promise<T[]>;
  end(): Promise<void>;
}

/**
 * The `qmath_localdev` stack from `pnpm dev:setup`: keys from `supabase status`, secrets from `.env.local`. Throws unless
 * the web app is configured for this local stack and for no hosted service.
 */
export function localStack(): Stack {
  const status = parseEnv(
    execFileSync('pnpm', ['exec', 'supabase', '--workdir', '.local-dev', 'status', '-o', 'env'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }),
  );
  const need = (name: string) => status[name] ?? fail(`supabase status has no ${name}`);
  const web = parseEnv(readFileSync(webEnvFile, 'utf8'));
  const apiUrl = need('API_URL');
  if (web['NEXT_PUBLIC_SUPABASE_URL'] !== apiUrl || !LOOPBACK.has(new URL(apiUrl).hostname)) {
    fail('apps/web/.env.local does not point at the local stack: run pnpm dev:setup');
  }
  const hosted = HOSTED.filter((name) => Boolean(web[name] || process.env[name]));
  if (hosted.length > 0) fail(`unset ${hosted.join(', ')}: the e2e suites never call hosted services`);
  const pool = new pg.Pool({ connectionString: need('DB_URL'), max: 2 });
  return {
    web,
    apiUrl,
    anonKey: need('ANON_KEY'),
    serviceRoleKey: need('SERVICE_ROLE_KEY'),
    sql: async <T>(text: string, values: unknown[] = []) => (await pool.query(text, values)).rows as T[],
    end: () => pool.end(),
  };
}

function fail(message: string): never {
  throw new Error(message);
}

/** `POST /api/internal/{consumers|jobs}/{name}`, signed as pg_net signs it (`platform.trigger_consumers`, `platform.call_job`). */
export function postInternal(stack: Stack, kind: 'consumers' | 'jobs', name: string): Promise<Response> {
  const token = signConsumerToken(name, stack.web['CONSUMER_SECRET'] ?? '', Date.now() / 1000);
  return fetch(`${WEB_URL}/api/internal/${kind}/${name}`, { method: 'POST', headers: { authorization: `Bearer ${token}` } });
}

/**
 * One turn of the event pipeline, instead of waiting for pg_cron: dispatches every outbox to its queues
 * (`outbox-dispatch`, 10 s) and drains the consumers (`consumer-drain`, 30 s). Throws when a consumer fails. Call it inside
 * `expect(...).toPass(SETTLE)`, which turns again like pg_cron does and reports the last error if none succeeds;
 * `expect.poll` gives up on the first throw.
 */
export async function pump(stack: Stack, modules: readonly string[] = MODULES): Promise<void> {
  await stack.sql('select platform.dispatch_outbox()');
  await Promise.all(
    modules.map(async (module) => {
      const res = await postInternal(stack, 'consumers', module);
      if (res.ok) return;
      const message = `consumer ${module} answered ${res.status}: ${await res.text()}`;
      // A retry may still pass: keep the failure visible in the run's output.
      process.stderr.write(`${message}\n`);
      throw new Error(message);
    }),
  );
}

/**
 * The rows that name the user, per module schema and table: every base table with a `user_id` column, plus the
 * analytics tables keyed by the user's pseudonyms. Tombstones are left out; only tables with rows are listed.
 */
export async function userRows(stack: Stack, userId: string, pseudoIds: string[]): Promise<Record<string, Record<string, number>>> {
  const tables = await stack.sql<{ schema: string; table: string; column: 'user_id' | 'pseudo_id' }>(
    `select c.table_schema as schema, c.table_name as table, c.column_name as column
       from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
      where t.table_type = 'BASE TABLE' and c.table_schema = any ($1) and c.column_name in ('user_id', 'pseudo_id')
        and c.table_name <> 'tombstones'
      order by 1, 2`,
    [MODULES],
  );
  const found: Record<string, Record<string, number>> = {};
  for (const { schema, table, column } of tables) {
    const ids = column === 'user_id' ? [userId] : pseudoIds;
    const [row] = await stack.sql<{ n: number }>(`select count(*)::int as n from "${schema}"."${table}" where "${column}" = any ($1)`, [ids]);
    if (row && row.n > 0) (found[schema] ??= {})[table] = row.n;
  }
  return found;
}
