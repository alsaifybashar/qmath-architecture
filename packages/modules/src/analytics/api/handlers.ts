import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import { BODY_LIMITS, checkMaintenance, hashBody, parseJsonBody, problems, readBody, readIdempotencyKey, ulid } from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { Logger, Metrics } from '@qmath/server/obs';
import type { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import { anonymousBatchSchema, eventBatchSchema, filterAnonymous, filterEvents } from '../domain/ingest.js';
import type { DropReason, Filtered, RawEvent } from '../domain/ingest.js';
import { BEACON_LIMIT, createRateLimiter } from '../ingest/rate-limit.js';
import * as repo from '../repo/analytics-repo.js';
import type { UserState } from '../repo/analytics-repo.js';

const MODULE = 'analytics';
const HEADERS = { 'cache-control': 'private, no-store' };
const STATE_TTL_MS = 60_000;
const STATE_CACHE_MAX = 10_000;

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface AnalyticsApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  metrics: Metrics;
  logger: Logger;
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  pauseOptionalTracking?: boolean;
  now?: () => number;
}

export type AnalyticsHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

function parse<S extends z.ZodType>(schema: S, raw: string): z.infer<S> {
  const result = schema.safeParse(parseJsonBody(raw));
  if (!result.success) {
    throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return result.data;
}

/** Student route handlers for /api/analytics/v1 (api.md §4.5). Ingestion never fails a learner: it drops and counts. */
export function createAnalyticsApi(deps: AnalyticsApiDeps) {
  const now = deps.now ?? Date.now;
  const system = { kind: 'system' } as const;
  const newId = () => ulid(now());
  // Consent and tombstone per user, cached 60 s per instance (README §5.5).
  const states = new Map<string, { state: UserState; expires: number }>();
  // Per verified `qm:uid`; the anonymous beacon has no such key and relies on the Vercel Firewall limit (README §8).
  const rateLimit = createRateLimiter(BEACON_LIMIT, now);

  async function userState(userId: string): Promise<UserState> {
    const hit = states.get(userId);
    if (hit && hit.expires > now()) return hit.state;
    const state = await deps.db.run(system, (tx) => repo.userState(tx, userId));
    if (states.size >= STATE_CACHE_MAX) states.clear();
    states.set(userId, { state, expires: now() + STATE_TTL_MS });
    return state;
  }

  async function maintenance(request: Request): Promise<void> {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
  }

  function accepted(total: number, filtered: Filtered, store: (rows: RawEvent[]) => Promise<number>): Promise<HttpResult> {
    const result = async (stored: number, oversized = 0) => {
      const dropped = { ...filtered.dropped, oversized: (filtered.dropped.oversized ?? 0) + oversized };
      for (const [reason, n] of Object.entries(dropped) as [DropReason, number][]) {
        if (n > 0) deps.metrics.increment('analytics_events_dropped_total', { drop_reason: reason }, n);
      }
      return { status: 202, body: { accepted: stored, dropped: total - stored }, headers: HEADERS };
    };
    if (filtered.rows.length === 0) return result(0);
    return store(filtered.rows).then(
      (stored) => result(stored, filtered.rows.length - stored),
      (error: unknown) => {
        deps.logger.warn('analytics insert failed', { errorName: error instanceof Error ? error.name : typeof error, events: filtered.rows.length });
        return result(0);
      },
    );
  }

  const ingestEvents: AnalyticsHandler = async (request, ctx) => {
    await maintenance(request);
    const claims = await deps.verifyToken(await deps.accessToken(request));
    const { qmathUserId: uid, tenant } = studentFromClaims(claims);
    const raw = await readBody(request, BODY_LIMITS.analytics);
    const { events } = parse(eventBatchSchema, raw);
    const run = async (): Promise<HttpResult> => {
      if (deps.pauseOptionalTracking) {
        return { status: 202, body: { accepted: 0, dropped: events.length }, headers: HEADERS };
      }
      let state: UserState;
      try {
        state = await userState(uid);
      } catch (error) {
        deps.logger.warn('analytics consent lookup failed', { errorName: error instanceof Error ? error.name : typeof error });
        return { status: 202, body: { accepted: 0, dropped: events.length }, headers: HEADERS };
      }
      // An erased user's token can outlive the erasure by up to an hour; a new pseudonym would undo it.
      const filtered = state.tombstoned ? { rows: [], dropped: { no_consent: events.length } } : rateLimit(uid, filterEvents(events, state.consent, newId));
      return accepted(events.length, filtered, (rows) =>
        deps.db.run(system, async (tx) => repo.insertEvents(tx, await repo.pseudonym(tx, uid, tenant), tenant, rows)),
      );
    };
    const key = readIdempotencyKey(ctx.headers, false);
    return key === undefined ? run() : deps.idempotency({ scope: uid, key, bodyHash: hashBody(raw) }, run);
  };

  const ingestAnonymousEvents: AnalyticsHandler = async (request) => {
    await maintenance(request);
    const { events } = parse(anonymousBatchSchema, await readBody(request, BODY_LIMITS.analytics));
    const filtered = filterAnonymous(events, newId);
    // The release string stays in the log and is never a metric dimension (ADR-0040).
    if (filtered.releases.length > 0) deps.logger.info('client beacon', { releases: filtered.releases.join(','), events: events.length });
    return accepted(events.length, filtered, (rows) =>
      deps.db.run(system, (tx) => repo.insertEvents(tx, repo.ANONYMOUS_PSEUDO_ID, 'b2c', rows)),
    );
  };

  const getHealth: AnalyticsHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run(system, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return { status: 200, body: { status: 'ok', module: MODULE, version: deps.version }, headers: HEADERS };
  };

  return { ingestEvents, ingestAnonymousEvents, getHealth };
}

export type AnalyticsApi = ReturnType<typeof createAnalyticsApi>;
