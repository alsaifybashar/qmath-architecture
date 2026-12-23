import { lowerCaseHeaders, problems } from '@qmath/server';
import type { Claims } from '@qmath/authz';
import { fakeDb } from '../../fake-db.test-helper.js';
import type { HealthPorts } from '../domain/ports/index.js';
import { createAdminApi } from './index.js';

export const ADMIN_ID = '01JTESTADMNA000000000000AA';
export const OTHER_ID = '01JTESTADMNB000000000000BB';
export const NOW = Date.parse('2026-12-11T12:00:00Z');
export const NOW_SEC = NOW / 1000;

export function adminClaims(overrides: Record<string, unknown> = {}): Claims {
  return {
    role: 'authenticated',
    'qm:uid': ADMIN_ID,
    'qm:tenant': 'b2c',
    aal: 'aal2',
    amr: [
      { method: 'password', timestamp: NOW_SEC - 3600 },
      { method: 'totp', timestamp: NOW_SEC - 60 },
    ],
    ...overrides,
  };
}

export interface AuditInsert {
  auditId: string;
  phase: string;
  requestId: string;
  correlationId: string;
  actorUserId: string;
  actorRoles: string[];
  ip: string | null;
  aal: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  reason: string | null;
  result: string | null;
}

export interface FakeAdminDbOptions {
  /** `undefined`: no `admin.admins` row (or a disabled one, which the query filters out). */
  roles?: string[] | undefined;
  failAudit?: (phase: string) => boolean;
  lookupFails?: boolean | Error;
  rows?: (text: string, values: readonly unknown[]) => unknown[] | undefined;
}

export function fakeAdminDb(options: FakeAdminDbOptions = {}) {
  const audits: AuditInsert[] = [];
  const { db, calls } = fakeDb((text, values) => {
    if (text.includes('from admin.admins')) {
      if (options.lookupFails) return options.lookupFails === true ? new Error('db down') : options.lookupFails;
      return options.roles === undefined ? [] : [{ roles: options.roles }];
    }
    if (text.includes('insert into admin.audit_log')) {
      const v = values as (string | string[] | null)[];
      const text1 = (i: number) => v[i] as string;
      const opt = (i: number) => (v[i] ?? null) as string | null;
      if (options.failAudit?.(text1(1))) return Object.assign(new Error('audit insert failed'), { code: '42501' });
      audits.push({
        auditId: text1(0), phase: text1(1), requestId: text1(2), actorUserId: text1(3), actorRoles: v[4] as string[], ip: opt(5),
        aal: text1(6), action: text1(7), targetType: opt(8), targetId: opt(9), reason: opt(10), result: opt(11),
        correlationId: text1(13),
      });
      return [];
    }
    return options.rows?.(text, values) ?? [];
  });
  return { db, calls, audits };
}

export function allUnknownPorts(): HealthPorts {
  const down = async (): Promise<never> => {
    throw problems.dependencyUnavailable();
  };
  return {
    uptimeChecks: { states: down }, errorRates: { rates: down }, dlqDepths: { depths: down }, outboxLag: { lagSec: down },
    staleJobs: { counts: down }, breakers: { states: down }, availability: { monthlySli: down },
  };
}

/** The admin API wired to a fake database and a token table: `token-<name>` maps to claims. */
export function buildApi(options: FakeAdminDbOptions & { tokens?: Record<string, Claims>; ports?: HealthPorts; sessionToken?: string } = {}) {
  const fake = fakeAdminDb(options);
  const tokens = options.tokens ?? { good: adminClaims() };
  let n = 0;
  const logs: Record<string, unknown>[] = [];
  const api = createAdminApi({
    db: fake.db,
    verifyToken: async (token) => {
      const claims = token === undefined ? undefined : tokens[token];
      if (claims === undefined) throw problems.unauthenticated();
      return claims;
    },
    ...(options.sessionToken === undefined ? {} : { sessionToken: async () => options.sessionToken }),
    healthPorts: options.ports ?? allUnknownPorts(),
    aiSpend: { monthToDate: async () => ({ spent: 0, cap: 0 }) },
    now: () => NOW,
    newId: () => `01JTESTID${String(++n).padStart(17, '0')}`,
    log: (entry) => logs.push(entry),
  });
  return { api, logs, ...fake };
}

export function req(path: string, init: { token?: string; headers?: Record<string, string>; method?: string } = {}): Request {
  const headers: Record<string, string> = { ...init.headers };
  if (init.token !== undefined) headers['authorization'] = `Bearer ${init.token}`;
  return new Request(`https://admin.qmath.invalid/api/admin${path}`, { method: init.method ?? 'GET', headers });
}

export const ctxOf = (request: Request) => ({ correlationId: 'corr-12345678', headers: lowerCaseHeaders(request.headers) });

export const call = <Args extends unknown[]>(
  handler: (request: Request, context: ReturnType<typeof ctxOf>, ...args: Args) => Promise<unknown>,
  request: Request,
  ...args: Args
) => handler(request, ctxOf(request), ...args);

/** Mirrors what `route()` does with a thrown problem, so tests can assert status and body. */
export async function invoke<Args extends unknown[]>(
  handler: (request: Request, context: ReturnType<typeof ctxOf>, ...args: Args) => Promise<{ status: number; body?: unknown } | Response>,
  request: Request,
  ...args: Args
): Promise<{ status: number; body?: unknown; code?: string }> {
  try {
    const result = await handler(request, ctxOf(request), ...args);
    if (result instanceof Response) return { status: result.status, body: await result.json() };
    return result;
  } catch (error) {
    const e = error as { code?: string; status?: number };
    if (e.code === undefined || e.status === undefined) throw error;
    return { status: e.status, code: e.code };
  }
}
