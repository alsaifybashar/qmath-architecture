import { PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { MODULES } from '../../index.js';
import type { ModuleKey } from '../../index.js';
import type { FlagRow } from '../domain/flags.js';
import type { MaintenanceRow } from '../domain/maintenance.js';

export interface ClientModuleState {
  enabled?: false;
  maintenance?: true;
  message?: { en: string; sv: string };
}

/** `/api/config/client.json` (README §4.5): module keys, booleans and the admin's bilingual messages only. */
export interface ClientConfig {
  modules: Partial<Record<ModuleKey, ClientModuleState>>;
}

/** A flag with this key gates the module in the student shell: `enabled: false` hides it. */
export const moduleFlagKey = (module: ModuleKey): string => `module.${module}`;

export const CLIENT_CONFIG_BUCKET = 'client-config';
export const CLIENT_CONFIG_KEY = 'client.json';
// max-age=0 so browsers never cache a maintenance state heuristically; the CDN still caches 60 s.
const CACHE_CONTROL = 'public, max-age=0, s-maxage=60';
const ATTEMPTS = 3;
const TIMEOUT_MS = 2_000;

/** Only modules with something to say: a missing entry, like a missing file, means available. */
export function buildClientConfig(flags: readonly FlagRow[], maintenance: readonly MaintenanceRow[]): ClientConfig {
  const off = new Set(flags.filter((flag) => !flag.enabled).map((flag) => flag.key));
  const down = new Map(maintenance.filter((row) => row.enabled).map((row) => [row.module, row]));
  const modules: ClientConfig['modules'] = {};
  for (const module of MODULES) {
    const row = down.get(module);
    const state: ClientModuleState = {
      ...(off.has(moduleFlagKey(module)) ? { enabled: false as const } : {}),
      ...(row === undefined ? {} : { maintenance: true as const }),
      ...(row?.message_en && row.message_sv ? { message: { en: row.message_en, sv: row.message_sv } } : {}),
    };
    if (Object.keys(state).length > 0) modules[module] = state;
  }
  return { modules };
}

export type PublishClientConfig = (config: ClientConfig, correlationId: string) => Promise<void>;

type Env = Record<string, string | undefined>;

function defaultLog(entry: Record<string, unknown>): void {
  process.stderr.write(`${JSON.stringify({ level: 'error', module: 'admin', ...entry })}\n`);
}

type Put = (command: PutObjectCommand) => Promise<unknown>;

function s3Put(env: Env): Put | undefined {
  const endpoint = env['SUPABASE_S3_ENDPOINT'];
  const accessKeyId = env['SUPABASE_S3_ACCESS_KEY_ID'];
  const secretAccessKey = env['SUPABASE_S3_SECRET_ACCESS_KEY'];
  if (!endpoint || !accessKeyId || !secretAccessKey) return undefined;
  const client = new S3Client({ endpoint, region: env['SUPABASE_S3_REGION'] ?? 'eu-central-1', forcePathStyle: true, maxAttempts: 1, credentials: { accessKeyId, secretAccessKey } });
  return (command) => client.send(command, { abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
}

/**
 * Writes client.json to the public Storage bucket through the S3 protocol, with the Storage S3 key from the environment
 * (never the `service_role` key). Never throws: the config change has committed, so a failure leaves the old file,
 * is logged, and the next config change republishes the whole state. Without configuration it logs and skips.
 * shortcut: copies the minimal PutObject of #70/#76; merge with the content publisher store once #70/#76 land.
 * shortcut: no scheduled republish, so a file that failed all attempts stays stale until the next change; add one
 * to a cron when the admin app gets one.
 * shortcut: publishes run after commit, outside the config lock, so two changes within a second may land out of order
 * and leave the older state until the next change; fine for rare human-made changes, add a version guard if that changes.
 */
export function s3ClientConfigPublisher(env: Env = process.env, send?: Put, log: (entry: Record<string, unknown>) => void = defaultLog): PublishClientConfig {
  let put = send;
  return async (config, correlationId) => {
    const target = (put ??= s3Put(env));
    if (target === undefined) {
      log({ msg: 'client config not published: storage is not configured', correlationId });
      return;
    }
    const command = new PutObjectCommand({
      Bucket: CLIENT_CONFIG_BUCKET, Key: CLIENT_CONFIG_KEY, Body: JSON.stringify(config), ContentType: 'application/json', CacheControl: CACHE_CONTROL,
    });
    // 3 × 2 s plus backoff stays well inside the 25 s admin route budget (ADR-0032).
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      try {
        await target(command);
        return;
      } catch (error) {
        log({ msg: 'client config publish failed', attempt, error: error instanceof Error ? error.name : 'unknown', correlationId });
        if (attempt < ATTEMPTS) await new Promise((resolve) => setTimeout(resolve, 200 * attempt));
      }
    }
  };
}
