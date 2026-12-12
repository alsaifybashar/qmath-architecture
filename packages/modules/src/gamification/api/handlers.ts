import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import { checkMaintenance, hashBody, parseJsonBody, problems, readBody, readIdempotencyKey, ulid } from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { EMPTY_CITY, checkPlacement, parsePlacement, toAchievements, toCity, toPoints } from '../domain/city.js';
import * as repo from '../repo/gamification-repo.js';

const MODULE = 'gamification';
const PRIVATE_HEADERS = { 'cache-control': 'private, no-store' };

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface GamificationApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => number;
}

export type GamificationHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

const isUniqueViolation = (error: unknown) => (error as { code?: unknown } | null)?.code === '23505';

export function createGamificationApi(deps: GamificationApiDeps) {
  const now = deps.now ?? Date.now;
  const system = { kind: 'system' } as const;

  async function authenticate(request: Request) {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
    const claims = await deps.verifyToken(await deps.accessToken(request));
    return { identity: studentFromClaims(claims), actor: { kind: 'student', claims } as const };
  }

  const ok = (status: number, body: unknown): HttpResult => ({ status, body, headers: PRIVATE_HEADERS });

  const getCity: GamificationHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    const body = await deps.db.run(actor, async (tx) =>
      toCity((await repo.city(tx, identity.qmathUserId)) ?? EMPTY_CITY, await repo.placements(tx, identity.qmathUserId)),
    );
    return ok(200, body);
  };

  const placeBuilding: GamificationHandler = async (request, ctx) => {
    const { identity } = await authenticate(request);
    const raw = await readBody(request);
    const placement = parsePlacement(parseJsonBody(raw));
    const key = readIdempotencyKey(ctx.headers, false);
    const userId = identity.qmathUserId;

    // Students cannot write gamification tables (RLS); the module places as the system actor after its checks.
    const place = async (): Promise<HttpResult> => {
      try {
        return await deps.db.run(system, async (tx) => {
          const city = (await repo.city(tx, userId, true)) ?? EMPTY_CITY;
          const cost = checkPlacement(city, await repo.occupied(tx, userId, placement.x, placement.y), placement);
          const updated = await repo.spend(tx, userId, city.version, cost);
          if (!updated) throw problems.conflict({ detail: 'The city changed; reload it' });
          await repo.insertPlacement(tx, { placementId: ulid(now()), userId, tenantId: identity.tenant, ...placement });
          return ok(201, toCity(updated, await repo.placements(tx, userId)));
        });
      } catch (error) {
        if (isUniqueViolation(error)) throw problems.conflict({ detail: 'The cell is taken' });
        throw error;
      }
    };
    return key === undefined ? place() : deps.idempotency({ scope: userId, key, bodyHash: hashBody(raw) }, place);
  };

  const listAchievements: GamificationHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    const rows = await deps.db.run(actor, (tx) => repo.progress(tx, identity.qmathUserId));
    return ok(200, { items: toAchievements(rows) });
  };

  const getPoints: GamificationHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    return ok(200, toPoints(await deps.db.run(actor, (tx) => repo.pointsBySource(tx, identity.qmathUserId))));
  };

  const getHealth: GamificationHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run(system, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return { status: 200, body: { status: 'ok', module: MODULE, version: deps.version }, headers: { 'cache-control': 'no-store' } };
  };

  return { getCity, placeBuilding, listAchievements, getPoints, getHealth };
}

export type GamificationApi = ReturnType<typeof createGamificationApi>;
