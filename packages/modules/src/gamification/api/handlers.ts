import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import { checkMaintenance, clientIp, encodeCursor, hashBody, parseJsonBody, parsePageParams, problems, readBody, readIdempotencyKey, ulid } from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { ModuleDb } from '../../db.js';
import { settleFocus } from '../engine/ledger.js';
import { EMPTY_CITY, checkPlacement, parsePlacement, toAchievements, toCity, toPoints } from '../domain/city.js';
import { DEFAULT_GOAL, PROGRESS_DAYS, addDays, biomeOf, islandLevel, parseFocus, parseGoal, parseWeek, selfReportedMax, stockholmDate, toFocus, toSummary, weekStart } from '../domain/island.js';
import type { Island, IslandReview, Progress } from '../domain/island.js';
import { campusOf } from '../domain/campus.js';
import { PRESENT_MS, parseReport, parseSharing, toPresence } from '../domain/presence.js';
import * as repo from '../repo/gamification-repo.js';
import * as islands from '../repo/island-repo.js';
import * as presence from '../repo/presence-repo.js';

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
  /** The study map (ADR-0070). Off: its routes answer 404. */
  studyMap?: boolean;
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

  const getIsland: GamificationHandler = async (request, ctx) => {
    const { identity, actor } = await authenticate(request);
    const userId = identity.qmathUserId;
    const at = now();
    const open = await deps.db.run(actor, (tx) => islands.openFocus(tx, userId));
    if (open && open.ends_at.getTime() <= at) {
      await deps.db.run(system, async (tx) => {
        await islands.lock(tx, userId);
        const session = await islands.openFocus(tx, userId);
        if (session && session.ends_at.getTime() <= at) await settleFocus(tx, userId, session, at, ctx.correlationId);
      });
    }
    const day = stockholmDate(at);
    const week = weekStart(day);
    const body = await deps.db.run(actor, async (tx): Promise<Island> => {
      const dailyGoal = ((await islands.goal(tx, userId)) ?? DEFAULT_GOAL) as Island['dailyGoal'];
      const row = (await islands.island(tx, userId, week)) ?? { week_start: week, biome: biomeOf(userId, week), xp: 0, xp_per_level: dailyGoal };
      const today = await islands.dayXp(tx, userId, day);
      const focus = await islands.openFocus(tx, userId);
      const reviewWeek = await islands.weekToReview(tx, userId, week);
      return {
        weekStart: week,
        biome: row.biome,
        xp: row.xp,
        xpPerLevel: row.xp_per_level,
        level: islandLevel(row.xp, row.xp_per_level),
        topics: await islands.topics(tx, userId, week),
        today: { date: day, xp: today.xp, focusMin: today.focus_min, selfReportedXp: today.self_reported, selfReportedMax: selfReportedMax(row.xp_per_level) },
        dailyGoal,
        ...(focus ? { focus: toFocus(focus) } : {}),
        ...(reviewWeek === undefined ? {} : { reviewWeek }),
      };
    });
    return ok(200, body);
  };

  const listIslands: GamificationHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    const { cursor, limit } = parsePageParams(new URL(request.url).searchParams);
    const week = weekStart(stockholmDate(now()));
    const from = cursor === undefined ? week : parseWeek(String(cursor['week']));
    const rows = await deps.db.run(actor, (tx) => islands.islandsBefore(tx, identity.qmathUserId, from < week ? from : week, limit + 1));
    const items = rows.slice(0, limit).map(toSummary);
    const last = items.at(-1);
    return ok(200, { items, nextCursor: rows.length > limit && last ? encodeCursor({ week: last.weekStart }) : null });
  };

  const getIslandReview: GamificationHandler<{ weekStart: string }> = async (request, _ctx, params) => {
    const { identity, actor } = await authenticate(request);
    const week = parseWeek(params.weekStart);
    const userId = identity.qmathUserId;
    const body = await deps.db.run(actor, async (tx): Promise<IslandReview> => {
      const row = await islands.islandWithFocus(tx, userId, week);
      if (!row) throw problems.notFound();
      return { island: toSummary(row), topics: await islands.topics(tx, userId, week), bySource: await islands.weekBySource(tx, userId, week) };
    });
    return ok(200, body);
  };

  const markIslandReviewed: GamificationHandler<{ weekStart: string }> = async (request, _ctx, params) => {
    const { identity } = await authenticate(request);
    const week = parseWeek(params.weekStart);
    const at = now();
    const found = await deps.db.run(system, (tx) =>
      islands.markReviewed(tx, identity.qmathUserId, week, weekStart(stockholmDate(at)), new Date(at).toISOString()),
    );
    if (!found) throw problems.notFound();
    return { status: 204, headers: PRIVATE_HEADERS };
  };

  const setGoal: GamificationHandler = async (request) => {
    const { identity } = await authenticate(request);
    const goal = parseGoal(parseJsonBody(await readBody(request)));
    await deps.db.run(system, (tx) => islands.setGoal(tx, identity.qmathUserId, identity.tenant, goal.dailyXp));
    return ok(200, goal);
  };

  const startFocusSession: GamificationHandler = async (request, ctx) => {
    const { identity } = await authenticate(request);
    const { minutes, topicId } = parseFocus(parseJsonBody(await readBody(request)));
    const userId = identity.qmathUserId;
    const at = now();
    const session = await deps.db.run(system, async (tx) => {
      await islands.lock(tx, userId);
      const open = await islands.openFocus(tx, userId);
      if (open && open.ends_at.getTime() > at) throw problems.conflict({ detail: 'A focus session is running' });
      if (open) await settleFocus(tx, userId, open, at, ctx.correlationId);
      return islands.insertFocus(tx, {
        sessionId: ulid(at),
        userId,
        tenantId: identity.tenant,
        topicId,
        startedAt: new Date(at).toISOString(),
        endsAt: new Date(at + minutes * 60_000).toISOString(),
      });
    });
    return ok(201, toFocus(session));
  };

  const endFocusSession: GamificationHandler<{ sessionId: string }> = async (request, ctx, params) => {
    const { identity } = await authenticate(request);
    if (!/^[0-9A-HJKMNP-TV-Z]{26}$/.test(params.sessionId)) throw problems.notFound();
    const userId = identity.qmathUserId;
    const result = await deps.db.run(system, async (tx) => {
      await islands.lock(tx, userId);
      const open = await islands.openFocus(tx, userId);
      if (open?.session_id === params.sessionId) return settleFocus(tx, userId, open, now(), ctx.correlationId);
      return islands.settledFocus(tx, userId, params.sessionId);
    });
    if (!result) throw problems.notFound();
    return ok(200, result);
  };

  const getProgress: GamificationHandler = async (request) => {
    const { identity, actor } = await authenticate(request);
    const from = addDays(stockholmDate(now()), 1 - PROGRESS_DAYS);
    const body = await deps.db.run(
      actor,
      async (tx): Promise<Progress> => ({
        days: await islands.progressDays(tx, identity.qmathUserId, from),
        topics: await islands.progressTopics(tx, identity.qmathUserId, from),
      }),
    );
    return ok(200, body);
  };

  /** The student is on the course now. Answers with how many others are, never with who. */
  const reportPresence: GamificationHandler = async (request, ctx) => {
    const { identity } = await authenticate(request);
    if (!deps.studyMap) throw problems.notFound();
    const { courseId } = parseReport(parseJsonBody(await readBody(request)));
    const userId = identity.qmathUserId;
    const at = now();
    const body = await deps.db.run(system, async (tx) => {
      const sharing = await presence.sharesCampus(tx, userId);
      // The address is only looked at while the student shares the university, and it goes no further.
      const campus = sharing ? campusOf(clientIp(ctx.headers)) : undefined;
      await presence.report(tx, { userId, tenantId: identity.tenant, courseId, campus, at: new Date(at).toISOString() });
      return toPresence(await presence.others(tx, userId, courseId, new Date(at - PRESENT_MS).toISOString()), sharing, campus);
    });
    return ok(200, body);
  };

  const getCampusSharing: GamificationHandler = async (request) => {
    const { identity } = await authenticate(request);
    if (!deps.studyMap) throw problems.notFound();
    return ok(200, { share: await deps.db.run(system, (tx) => presence.sharesCampus(tx, identity.qmathUserId)) });
  };

  const setCampusSharing: GamificationHandler = async (request) => {
    const { identity } = await authenticate(request);
    if (!deps.studyMap) throw problems.notFound();
    const { share, policyVersion } = parseSharing(parseJsonBody(await readBody(request)));
    const at = new Date(now()).toISOString();
    await deps.db.run(system, (tx) =>
      share ? presence.grant(tx, identity.qmathUserId, identity.tenant, policyVersion, at).then(() => undefined) : presence.withdraw(tx, identity.qmathUserId, at),
    );
    return ok(200, { share });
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

  return {
    getCity,
    placeBuilding,
    getIsland,
    listIslands,
    getIslandReview,
    markIslandReviewed,
    setGoal,
    startFocusSession,
    endFocusSession,
    getProgress,
    listAchievements,
    getPoints,
    reportPresence,
    getCampusSharing,
    setCampusSharing,
    getHealth,
  };
}

export type GamificationApi = ReturnType<typeof createGamificationApi>;
