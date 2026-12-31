import { randomInt } from 'node:crypto';
import { studentFromClaims } from '@qmath/authz';
import type { TokenVerifier } from '@qmath/authz';
import { checkMaintenance, hashBody, parseJsonBody, problems, readBody, readIdempotencyKey } from '@qmath/server';
import type { HttpResult, IdempotencyRunner, MaintenanceChecker } from '@qmath/server';
import type { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import type { AnswerRecord, OpenMistake } from '../../exams/answer-history/index.js';
import {
  ULID,
  dismissSchema,
  practiceSetSchema,
  progressOf,
  reasonText,
  selectPracticeItems,
  strengthsAndWeaknesses,
  studyHabits,
} from '../domain/learner.js';
import { NO_ANSWERS, insights } from '../engine/insights.js';
import { reviewDates, stockholmDate } from '../engine/review.js';
import * as repo from '../repo/adaptive-repo.js';
import type { MasteryRow, RecommendationRow } from '../repo/adaptive-repo.js';

const MODULE = 'adaptive';
const HEADERS = { 'cache-control': 'private, no-store' };
const RECOMMENDATIONS = 20;
const REVIEW_TOPICS = 50;
/** Longer than any healthy read from another module. A database that hangs would otherwise use the whole 10 s of the route. */
const READ_MS = 1_500;

export interface ApiContext {
  correlationId: string;
  /** Request headers with lower-case names. */
  headers: Record<string, string>;
}

export interface AdaptiveApiDeps {
  db: ModuleDb;
  maintenance: MaintenanceChecker;
  idempotency: IdempotencyRunner;
  verifyToken: TokenVerifier;
  /** The Supabase access token of the request: `Authorization: Bearer`, else the SSR session cookie. */
  accessToken: (request: Request) => Promise<string | undefined>;
  /** Content's order of a course's live exercises. */
  exerciseOrder: (courseId: string) => Promise<readonly string[]>;
  /** Exams' history of a student's exercise answers. It sees every student: call it only with the user of the token. */
  answers: (userId: string) => Promise<readonly AnswerRecord[]>;
  /** The exercises on the student's /mistakes page, from exams. Like `answers`: only with the user of the token. */
  openMistakes: (userId: string) => Promise<readonly OpenMistake[]>;
  /** Gets an error that the route answers without. */
  onError: (error: unknown, correlationId: string) => void;
  /** True when every environment variable the module needs is present. */
  configured: () => boolean;
  version: string;
  now?: () => number;
  /** 0 ≤ x < 1, for practice-set tie breaks. */
  random?: () => number;
}

export type AdaptiveHandler<P = undefined> = (request: Request, ctx: ApiContext, params: P) => Promise<HttpResult>;

function parse<S extends z.ZodType>(schema: S, raw: string): z.infer<S> {
  const result = schema.safeParse(raw.trim() === '' ? {} : parseJsonBody(raw));
  if (!result.success) {
    throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return result.data;
}

/** Rejects when `read` takes longer than `READ_MS`; what it does after that is ignored. */
async function inTime<T>(read: Promise<T>, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} took longer than ${READ_MS} ms`)), READ_MS);
  });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}

const toRecommendation = (r: RecommendationRow, courseId: string) => ({
  recommendationId: r.recommendation_id,
  type: r.item_type,
  id: r.item_id,
  courseId,
  reasonCode: r.reason_code,
  reason: reasonText(r.reason_code),
  ...(r.topic_id === null ? {} : { topicId: r.topic_id }),
});

const toMastery = (r: MasteryRow) => ({ topicId: r.topic_id, mastery: Number(r.mastery) });

/** Student route handlers for /api/adaptive/v1 (api.md §4.6). */
export function createAdaptiveApi(deps: AdaptiveApiDeps) {
  const now = deps.now ?? Date.now;
  const random = deps.random ?? (() => randomInt(2 ** 32) / 2 ** 32);
  const system = { kind: 'system' } as const;

  async function caller(request: Request) {
    const problem = await checkMaintenance(deps.maintenance, MODULE, request.method, new URL(request.url).pathname, now());
    if (problem) throw problem;
    const claims = await deps.verifyToken(await deps.accessToken(request));
    return { uid: studentFromClaims(claims).qmathUserId, student: { kind: 'student', claims } as const };
  }
  type Caller = Awaited<ReturnType<typeof caller>>;

  function idempotent(c: Caller, ctx: ApiContext, raw: string, fn: () => Promise<HttpResult>): Promise<HttpResult> {
    const key = readIdempotencyKey(ctx.headers, false);
    return key === undefined ? fn() : deps.idempotency({ scope: c.uid, key, bodyHash: hashBody(raw) }, fn);
  }

  const ok = (body: unknown): HttpResult => ({ status: 200, body, headers: HEADERS });

  /**
   * The recommendations whose item is still published, with its course: a stored one stays until the student's next
   * activity. The topic graph is module data, not student-readable, so it is read as the system actor.
   */
  async function published(rows: RecommendationRow[]) {
    if (rows.length === 0) return [];
    const courses = await deps.db.run(system, (tx) => repo.itemCourses(tx, rows.map((r) => r.item_id)));
    return rows.flatMap((r) => {
      const courseId = courses.get(r.item_id);
      return courseId === undefined ? [] : [toRecommendation(r, courseId)];
    });
  }

  /**
   * The practised topics that return today or were due earlier, longest due first, with exercises to practise them. Content
   * decides which of those the student can open, so the page checks them and shows the first few topics (ADR-0055).
   */
  async function reviewToday(reviewOn: ReadonlyMap<string, string>) {
    const today = stockholmDate(now());
    const due = [...reviewOn].filter(([, on]) => on <= today).sort((a, b) => a[1].localeCompare(b[1])).map(([topicId]) => topicId);
    if (due.length === 0) return [];
    const exercises = await deps.db.run(system, (tx) => repo.topicExercises(tx, due));
    return due
      .flatMap((topicId) => {
        const found = exercises.get(topicId);
        return found === undefined ? [] : [{ topicId, ...found }];
      })
      .slice(0, REVIEW_TOPICS);
  }

  const getDashboard: AdaptiveHandler = async (request) => {
    const c = await caller(request);
    const { recommendations, snoozed, reviewOn, body: own } = await deps.db.run(c.student, async (tx) => {
      const [summary, topics, habits, recommendations, snoozed, practised, exams] = [
        await repo.dashboardSummary(tx, c.uid),
        await repo.mastery(tx, c.uid, undefined),
        await repo.habitsLast30(tx, c.uid),
        await repo.recommendations(tx, c.uid, RECOMMENDATIONS),
        await repo.snoozedItems(tx, c.uid),
        await repo.practiceDays(tx, c.uid),
        await repo.examResults(tx, c.uid),
      ];
      return {
        recommendations,
        snoozed,
        reviewOn: reviewDates(practised, new Map(topics.map((t) => [t.topic_id, Number(t.mastery)]))),
        body: {
          progress: progressOf(summary?.summary),
          ...strengthsAndWeaknesses(topics.map(toMastery)),
          studyHabits: studyHabits(habits),
          streak: { current: summary?.current_streak ?? 0, longest: summary?.longest_streak ?? 0 },
          ...(exams.results.length === 0
            ? {}
            : {
                examResults: exams.results.map((r) => ({ date: r.day, share: Number(r.score) / Number(r.max_score), passed: r.passed })).reverse(),
                examTopics: exams.lost.map((t) => ({ topicId: t.topic_id, lostPoints: Number(t.lost) })),
              }),
        },
      };
    });
    const body = { ...own, reviewToday: await reviewToday(reviewOn) };
    const [topRecommendation] = await published(recommendations);
    if (topRecommendation) return ok({ ...body, topRecommendation });
    const recommendationSnoozed = snoozed.length > 0 && (await deps.db.run(system, (tx) => repo.itemCourses(tx, snoozed))).size > 0;
    return ok({ ...body, ...(recommendationSnoozed ? { recommendationSnoozed } : {}) });
  };

  const listRecommendations: AdaptiveHandler = async (request) => {
    const c = await caller(request);
    const rows = await deps.db.run(c.student, (tx) => repo.recommendations(tx, c.uid, RECOMMENDATIONS));
    return ok({ items: await published(rows) });
  };

  const dismissRecommendation: AdaptiveHandler<{ recommendationId: string }> = async (request, ctx, { recommendationId }) => {
    const c = await caller(request);
    if (!ULID.test(recommendationId)) throw problems.notFound();
    const raw = await readBody(request);
    const { snoozeDays } = parse(dismissSchema, raw);
    return idempotent(c, ctx, raw, async () => {
      if (!(await deps.db.run(c.student, (tx) => repo.dismiss(tx, c.uid, recommendationId, snoozeDays)))) throw problems.notFound();
      return { status: 204, headers: HEADERS };
    });
  };

  const getMastery: AdaptiveHandler = async (request) => {
    const c = await caller(request);
    const courseId = new URL(request.url).searchParams.get('courseId') ?? undefined;
    if (courseId !== undefined && !ULID.test(courseId)) throw problems.validationFailed([{ path: 'courseId', message: 'must be a ULID' }]);
    const rows = await deps.db.run(c.student, (tx) => repo.mastery(tx, c.uid, courseId));
    return ok({ ...(courseId ? { courseId } : {}), items: rows.map(toMastery) });
  };

  /** Computed on request and never stored (ADR-0063). Without the answers of exams it holds what adaptive knows itself. */
  const getInsights: AdaptiveHandler = async (request, ctx) => {
    const c = await caller(request);
    const { mastery, reviewOn, practised } = await deps.db.run(c.student, async (tx) => {
      const mastery = (await repo.mastery(tx, c.uid, undefined)).map(toMastery);
      const days = await repo.practiceDays(tx, c.uid);
      const practised = new Map<string, string>();
      for (const d of days) if (d.day > (practised.get(d.topic_id) ?? '')) practised.set(d.topic_id, d.day);
      return { mastery, reviewOn: reviewDates(days, new Map(mastery.map((t) => [t.topicId, t.mastery]))), practised };
    });
    const due = await reviewToday(reviewOn);
    const read = await inTime(Promise.all([deps.answers(c.uid), deps.openMistakes(c.uid)]), 'the answers').catch((error: unknown) => {
      deps.onError(error, ctx.correlationId);
      return undefined;
    });
    const topics = mastery.map((t) => {
      const [on, last] = [reviewOn.get(t.topicId), practised.get(t.topicId)];
      return { ...t, ...(on === undefined || last === undefined ? {} : { reviewOn: on, lastPractisedOn: last }) };
    });
    if (read === undefined) return ok({ answersAvailable: false, findings: [], reviewToday: due, topics });
    const [answers, open] = read;
    const states = await deps.db.run(system, (tx) => repo.exerciseStates(tx, [...new Set(answers.map((a) => a.exerciseId))]));
    const { topics: counts, ...found } = insights(
      answers.map((a) => ({ ...a, difficulty: states.get(a.exerciseId)?.difficulty ?? null })),
      open,
      due.map((t) => t.topicId),
    );
    return ok({ answersAvailable: true, ...found, reviewToday: due, topics: topics.map((t) => ({ ...t, ...(counts.get(t.topicId) ?? NO_ANSWERS) })) });
  };

  const createPracticeSet: AdaptiveHandler = async (request, ctx) => {
    const c = await caller(request);
    const raw = await readBody(request);
    const input = parse(practiceSetSchema, raw);
    return idempotent(c, ctx, raw, async () => {
      // The topic graph is module data, not student-readable. It does not know which exercises are premium: content leaves
      // those out when the student reads the set (ADR-0055).
      const items = await deps.db.run(system, (tx) => repo.courseExercises(tx, input.courseId, input.topicId));
      const { rows, attempted } = await deps.db.run(c.student, async (tx) => ({
        rows: await repo.mastery(tx, c.uid, input.courseId),
        attempted: await repo.attemptedExercises(tx, c.uid),
      }));
      const mastery = new Map(rows.map((r) => [r.topic_id, Number(r.mastery)]));
      // Practice must not fail for its order: without it the set follows the IDs.
      const order =
        input.focus === 'weak' && input.topicId === undefined
          ? await inTime(deps.exerciseOrder(input.courseId), 'the course order').catch((error: unknown) => {
              deps.onError(error, ctx.correlationId);
              return [];
            })
          : [];
      const itemIds = selectPracticeItems(items, mastery, attempted, input, random, order, new Map(rows.map((r) => [r.topic_id, r.misses])));
      return ok({ itemIds, unattemptedCount: itemIds.filter((id) => !attempted.has(id)).length });
    });
  };

  const getHealth: AdaptiveHandler = async () => {
    if (!deps.configured()) throw problems.dependencyUnavailable({ detail: 'Configuration is incomplete' });
    try {
      await deps.db.run(system, repo.healthProbe);
    } catch (error) {
      throw problems.dependencyUnavailable({ detail: 'Database check failed', cause: error });
    }
    return ok({ status: 'ok', module: MODULE, version: deps.version });
  };

  return { getDashboard, listRecommendations, dismissRecommendation, getMastery, getInsights, createPracticeSet, getHealth };
}

export type AdaptiveApi = ReturnType<typeof createAdaptiveApi>;
