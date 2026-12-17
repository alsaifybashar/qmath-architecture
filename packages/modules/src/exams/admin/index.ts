import { hasAdminGroup } from '@qmath/authz';
import type { AdminGroup, AdminIdentity } from '@qmath/authz';
import type { AdminComponents } from '@qmath/contracts/api';
import type { Sql } from '@qmath/events';
import { buildPage, parsePageParams, problems } from '@qmath/server';
import type { Page } from '@qmath/server';
import { z } from 'zod';
import type { ModuleDb } from '../../db.js';
import type { ItemStatus } from '../domain/exam.js';
import { iso } from '../domain/grading.js';
import type { QuestionType } from '../domain/grading.js';
import { finalizeAttempt } from '../repo/exams-repo.js';

type S = AdminComponents['schemas'];
export type NeedsReviewItem = S['NeedsReviewItem'];
export type ReviewDecision = S['ReviewDecision'];

/**
 * Exams operations for the admin app (api.md §4.11, ADR-0036), called only by admin route handlers inside `withAdmin`,
 * which has already verified the token, `aal2` and written the intent audit row. Each operation checks the role again,
 * so a student identity (no admin groups) is refused here too.
 *
 * The queue holds AI-graded items the grader could not settle (`NEEDS_REVIEW`, `UNDETERMINED`), whose `requestId` is
 * the attempt ID, and open student review requests, whose `requestId` is the review request ID.
 */
export interface ExamsAdminPort {
  listNeedsReview(admin: AdminIdentity, query: URLSearchParams): Promise<Page<NeedsReviewItem>>;
  decide(admin: AdminIdentity, requestId: string, questionId: string, input: unknown, ctx: { correlationId: string }): Promise<NeedsReviewItem>;
}

const REVIEWERS: readonly AdminGroup[] = ['grader', 'admin-support'];
const GRADERS: readonly AdminGroup[] = ['grader'];
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;
const system = { kind: 'system' } as const;

const decisionSchema = z.strictObject({ score: z.number().min(0), feedback: z.string().min(1).max(2000) });

interface QueueRow {
  request_id: string;
  question_id: string;
  reason: 'NEEDS_REVIEW' | 'STUDENT_REQUEST';
  provisional: boolean;
  queued_at: Date;
  /** `queued_at` as Postgres prints it, to the microsecond, for the cursor. */
  queued_key?: string;
}

function assertAdmin(admin: AdminIdentity, groups: readonly AdminGroup[]): void {
  if (!ULID.test(admin?.adminId) || !Array.isArray(admin.groups) || !hasAdminGroup(admin, groups)) throw problems.forbidden();
}

const QUEUE = `
  select *, queued_at::text queued_key from (
    select i.attempt_id request_id, i.question_id, 'NEEDS_REVIEW' reason, coalesce(i.provisional, true) provisional,
           i.updated_at queued_at
      from exams.attempt_items i where i.status in ('NEEDS_REVIEW', 'UNDETERMINED')
    union all
    select r.request_id, r.question_id, 'STUDENT_REQUEST', coalesce(i.provisional, false), r.created_at
      from exams.review_requests r
      join exams.attempt_items i on i.attempt_id = r.attempt_id and i.question_id = r.question_id
     where r.decided_at is null
  ) q`;

export function createExamsAdmin(deps: { db: ModuleDb; now?: () => number }): ExamsAdminPort {
  const { db } = deps;
  const now = deps.now ?? Date.now;
  const toItem = (row: QueueRow): NeedsReviewItem => ({
    requestId: row.request_id,
    questionId: row.question_id,
    reason: row.reason,
    provisional: row.provisional,
    queuedAt: iso(row.queued_at),
    ageHours: Math.max(0, Math.round((now() - row.queued_at.getTime()) / 360_000) / 10),
  });

  return {
    async listNeedsReview(admin, query) {
      assertAdmin(admin, REVIEWERS);
      const page = parsePageParams(query);
      const c = page.cursor;
      const valid = (v: unknown): v is string => typeof v === 'string';
      const after = c && valid(c['q']) && !Number.isNaN(Date.parse(c['q'])) && valid(c['r']) && valid(c['k']) ? c : undefined;
      if (c !== undefined && after === undefined) throw problems.validationFailed([{ path: 'cursor', message: 'Invalid cursor' }]);
      const rows = await db.run(system, async (tx) =>
        (
          await tx.query<QueueRow>(
            `${QUEUE} where $1::timestamptz is null or (queued_at, request_id, question_id) > ($1, $2, $3)
              order by queued_at, request_id, question_id limit $4`,
            [after?.['q'] ?? null, after?.['r'] ?? null, after?.['k'] ?? null, page.limit + 1],
          )
        ).rows,
      );
      // A JS Date drops microseconds, so the cursor keeps Postgres' own text: no row is repeated across pages.
      const built = buildPage(rows, page.limit, (r) => ({ q: r.queued_key ?? iso(r.queued_at), r: r.request_id, k: r.question_id }));
      return { items: built.items.map(toItem), nextCursor: built.nextCursor };
    },

    async decide(admin, requestId, questionId, input, ctx) {
      assertAdmin(admin, GRADERS);
      if (!ULID.test(requestId) || !ULID.test(questionId)) throw problems.notFound();
      const parsed = decisionSchema.safeParse(input);
      if (!parsed.success) {
        throw problems.validationFailed(parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
      }
      const { score, feedback } = parsed.data;
      return db.run(system, (tx) => decideInTx(tx, admin.adminId, requestId, questionId, score, feedback, toItem, ctx.correlationId));
    },
  };
}

async function decideInTx(
  tx: Sql,
  adminId: string,
  requestId: string,
  questionId: string,
  score: number,
  feedback: string,
  toItem: (row: QueueRow) => NeedsReviewItem,
  correlationId: string,
): Promise<NeedsReviewItem> {
  const request = (
    await tx.query<{ attempt_id: string; user_id: string; decided_at: Date | null; created_at: Date }>(
      `select attempt_id, user_id, decided_at, created_at from exams.review_requests
        where request_id = $1 and question_id = $2 for update`,
      [requestId, questionId],
    )
  ).rows[0];
  if (request?.decided_at) throw problems.conflict();
  const attemptId = request?.attempt_id ?? requestId;
  const item = (
    await tx.query<{ user_id: string; status: ItemStatus | null; type: QuestionType | null; max_score: string | number | null; updated_at: Date }>(
      `select i.user_id, i.status, q.type, i.max_score, i.updated_at from exams.attempt_items i
         left join exams.question_bank q on q.question_id = i.question_id
        where i.attempt_id = $1 and i.question_id = $2 for update of i`,
      [attemptId, questionId],
    )
  ).rows[0];
  if (item === undefined) throw problems.notFound();
  // ADR-0036: a human decides an AI grade once it exists, or an item no grader could settle. Never an auto-graded
  // item, and never an AI grade still in flight, which would overwrite the decision when it lands.
  const aiGraded = item.type === 'aiGraded' && (item.status === 'GRADED' || item.status === 'NEEDS_REVIEW');
  if (request === undefined ? !(aiGraded && item.status === 'NEEDS_REVIEW') && item.status !== 'UNDETERMINED' : !aiGraded) {
    throw problems.conflict({ detail: 'The item is not an AI grade awaiting review' });
  }
  if (item.max_score !== null && score > Number(item.max_score)) {
    throw problems.validationFailed([{ path: 'score', message: `Must be at most ${Number(item.max_score)}` }]);
  }
  // The grader writes one text; the student sees it whatever their locale.
  const bilingual = JSON.stringify({ en: feedback, sv: feedback });
  await tx.query(
    `update exams.attempt_items set status = 'GRADED', score = $3, feedback = $4::jsonb, provisional = false, graded_at = now()
      where attempt_id = $1 and question_id = $2`,
    [attemptId, questionId, score, bilingual],
  );
  // The final score also answers any open student request on the same item.
  await tx.query(
    `update exams.review_requests set decided_by = $3, decided_at = now(), final_score = $4, feedback = $5::jsonb
      where attempt_id = $1 and question_id = $2 and decided_at is null`,
    [attemptId, questionId, adminId, score, bilingual],
  );
  // exam.graded carries the human score in this transaction; final once no item waits for a grader.
  await finalizeAttempt(tx, item.user_id, attemptId, { correlationId });
  return {
    ...toItem({
      request_id: requestId,
      question_id: questionId,
      reason: request === undefined ? 'NEEDS_REVIEW' : 'STUDENT_REQUEST',
      provisional: false,
      queued_at: request?.created_at ?? item.updated_at,
    }),
    finalScore: score,
  };
}
