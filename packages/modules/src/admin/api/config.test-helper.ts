// Stateful in-memory fake: the rollback, conflict and monotonic-version tests need real row state, which a canned-result fake cannot give.
import { createIdempotencyRunner, problems } from '@qmath/server';
import type { Claims } from '@qmath/authz';
import type { IdempotencyRecord, IdempotencyStore } from '@qmath/server';
import type { Sql } from '@qmath/events';
import type { ModuleDb } from '../../db.js';
import type { ClientConfig, PublishClientConfig } from '../client-config/index.js';
import type { AiSpendPort } from '../domain/ports/index.js';
import { ADMIN_ID, NOW, adminClaims, allUnknownPorts } from './admin.test-helper.js';
import type { AuditInsert } from './admin.test-helper.js';
import { createAdminApi } from './index.js';

/** The database clock in tests, deliberately different from the app clock (NOW). */
export const DB_CLOCK = new Date('2026-12-12T09:00:00.000Z');

export const FLAG_ID = '01JTESTF1AG0000000000000AA';
export const ADMIN_ORIGIN = 'https://admin.qmath.invalid';

export interface FlagRow {
  flag_id: string;
  key: string;
  enabled: boolean;
  version: number;
  updated_at: Date;
}
export interface MaintRow {
  module: string;
  enabled: boolean;
  until: Date | null;
  message_en: string | null;
  message_sv: string | null;
  version: number;
  updated_at: Date;
}
export interface Outbox {
  eventId: string;
  source: string;
  detailType: string;
  envelope: { meta: Record<string, unknown>; data: Record<string, unknown> };
}

export interface State {
  flags: FlagRow[];
  maintenance: MaintRow[];
  outbox: Outbox[];
}

export interface MemoryOptions {
  roles?: string[] | undefined;
  flags?: FlagRow[];
  maintenance?: MaintRow[];
  costs?: { source: string; scope: string; amount: number; snapshot_at: Date | null }[];
  failOutbox?: boolean;
  /** Runs just before a conditional write, to simulate another admin changing the row first. */
  beforeWrite?: (state: State) => void;
}

export const flagRow = (over: Partial<FlagRow> = {}): FlagRow => ({
  flag_id: FLAG_ID, key: 'new-dashboard', enabled: false, version: 3, updated_at: new Date('2026-12-01T10:00:00Z'), ...over,
});
export const maintRow = (over: Partial<MaintRow> = {}): MaintRow => ({
  module: 'billing', enabled: true, until: null, message_en: null, message_sv: null, version: 2, updated_at: new Date('2026-12-02T10:00:00Z'), ...over,
});

/** A ModuleDb over in-memory tables for the SQL the config routes issue. A throw in `fn` restores the tables, as a rollback does. */
export function memoryAdminDb(options: MemoryOptions = {}) {
  const state: State = { flags: options.flags ?? [], maintenance: options.maintenance ?? [], outbox: [] };
  const audits: AuditInsert[] = [];
  const queries: { text: string; values: readonly unknown[] }[] = [];

  const query = async (text: string, v: readonly unknown[]): Promise<object[]> => {
    queries.push({ text, values: v });
    if (text.includes('pg_advisory_xact_lock')) return [];
    if (text.includes('coalesce(sum(version)')) {
      return [{ version: String([...state.flags, ...state.maintenance].reduce((sum, r) => sum + r.version, 0)), at: DB_CLOCK }];
    }
    if (text.includes('from admin.admins')) return options.roles === undefined ? [] : [{ roles: options.roles }];
    if (text.includes('insert into admin.audit_log')) {
      const a = v as (string | string[] | null)[];
      const s = (i: number) => a[i] as string;
      const o = (i: number) => (a[i] ?? null) as string | null;
      audits.push({
        auditId: s(0), phase: s(1), requestId: s(2), actorUserId: s(3), actorRoles: a[4] as string[], ip: o(5), aal: s(6), action: s(7),
        targetType: o(8), targetId: o(9), reason: o(10), result: o(11), correlationId: s(13),
        diff: a[12] === null || a[12] === undefined ? null : JSON.parse(a[12] as string),
      } as AuditInsert & { diff: unknown });
      return [];
    }
    if (text.includes('from admin.flags where key')) return state.flags.filter((f) => f.key === v[0]).map((f) => ({ ...f }));
    if (text.includes('from admin.flags order by key')) return state.flags.map((f) => ({ ...f })).sort((a, b) => a.key.localeCompare(b.key));
    if (text.includes('update admin.flags')) {
      options.beforeWrite?.(state);
      const flag = state.flags.find((f) => f.flag_id === v[0] && f.version === v[1]);
      if (flag === undefined) return [];
      Object.assign(flag, { enabled: v[2], version: flag.version + 1, updated_at: new Date(NOW) });
      return [{ ...flag }];
    }
    if (text.includes('from admin.maintenance where module')) return state.maintenance.filter((m) => m.module === v[0]).map((m) => ({ ...m }));
    if (text.includes('from admin.maintenance order by module')) return state.maintenance.map((m) => ({ ...m })).sort((a, b) => a.module.localeCompare(b.module));
    if (text.includes('select module from admin.maintenance where enabled')) {
      return state.maintenance.filter((m) => m.enabled).map((m) => ({ module: m.module })).sort((a, b) => a.module.localeCompare(b.module));
    }
    if (text.includes('insert into admin.maintenance')) {
      options.beforeWrite?.(state);
      if (state.maintenance.some((m) => m.module === v[1])) return [];
      const row: MaintRow = {
        module: v[1] as string, enabled: v[2] as boolean, until: v[3] === null ? null : new Date(v[3] as string),
        message_en: v[4] as string | null, message_sv: v[5] as string | null, version: 1, updated_at: new Date(NOW),
      };
      state.maintenance.push(row);
      return [{ ...row }];
    }
    if (text.includes('update admin.maintenance')) {
      options.beforeWrite?.(state);
      const row = state.maintenance.find((m) => m.module === v[0] && m.version === v[1]);
      if (row === undefined) return [];
      Object.assign(row, {
        enabled: v[2], until: v[3] === null ? null : new Date(v[3] as string), message_en: v[4], message_sv: v[5], version: row.version + 1,
        updated_at: new Date(NOW),
      });
      return [{ ...row }];
    }
    if (text.includes('insert into "admin".outbox')) {
      if (options.failOutbox) throw new Error('outbox insert failed');
      state.outbox.push({ eventId: v[0] as string, source: v[1] as string, detailType: v[2] as string, envelope: JSON.parse(v[3] as string) });
      return [];
    }
    if (text.includes('from admin.cost_snapshots')) return options.costs ?? [];
    return [];
  };

  const db: ModuleDb = {
    run: async (_actor, fn) => {
      const snapshot = structuredClone(state);
      const tx: Sql = { query: async <R extends object>(text: string, values: readonly unknown[] = []) => ({ rows: (await query(text, values)) as R[] }) };
      try {
        return await fn(tx);
      } catch (error) {
        Object.assign(state, snapshot);
        throw error;
      }
    },
    end: async () => undefined,
  };
  return { db, state, audits, queries };
}

export function memoryIdempotencyStore(): IdempotencyStore & { size(): number } {
  const records = new Map<string, IdempotencyRecord>();
  return {
    claim: async (key, record) => {
      const existing = records.get(key);
      if (existing) return existing;
      records.set(key, record);
      return undefined;
    },
    complete: async (key, result, expiresAt) => {
      const existing = records.get(key);
      if (existing) records.set(key, { ...existing, status: 'completed', result, expiresAt });
    },
    release: async (key) => {
      records.delete(key);
    },
    size: () => records.size,
  } as IdempotencyStore & { size(): number };
}

export interface ConfigApiOptions extends MemoryOptions {
  tokens?: Record<string, Claims>;
  sessionToken?: string;
  aiSpend?: AiSpendPort;
  allowedOrigins?: string[];
  publishClientConfig?: PublishClientConfig;
}

export function buildConfigApi(options: ConfigApiOptions = {}) {
  const memory = memoryAdminDb({ roles: ['admin-super'], ...options });
  const tokens = options.tokens ?? { good: adminClaims() };
  const store = memoryIdempotencyStore();
  let n = 0;
  const published: ClientConfig[] = [];
  const api = createAdminApi({
    db: memory.db,
    verifyToken: async (token) => {
      const claims = token === undefined ? undefined : tokens[token];
      if (claims === undefined) throw problems.unauthenticated();
      return claims;
    },
    ...(options.sessionToken === undefined ? {} : { sessionToken: async () => options.sessionToken }),
    idempotency: createIdempotencyRunner({ store, now: () => NOW }),
    allowedOrigins: options.allowedOrigins ?? [ADMIN_ORIGIN],
    healthPorts: allUnknownPorts(),
    aiSpend: options.aiSpend ?? { monthToDate: async () => ({ spent: 12.5, cap: 100 }) },
    now: () => NOW,
    newId: () => `01JTESTEVT${String(++n).padStart(16, '0')}`,
    log: () => undefined,
    publishClientConfig: options.publishClientConfig ?? (async (config) => void published.push(config)),
  });
  return { api, store, published, ...memory };
}

export function put(path: string, body: unknown, init: { token?: string; headers?: Record<string, string> } = {}): Request {
  const headers: Record<string, string> = { 'content-type': 'application/json', ...init.headers };
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  return new Request(`${ADMIN_ORIGIN}/api/admin${path}`, {
    method: 'PUT',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

export { ADMIN_ID };
