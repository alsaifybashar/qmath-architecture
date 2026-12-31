import type { ModuleDb } from '../../db.js';
import { CAN_OPEN, OPEN_MISTAKE, hasPremium } from '../repo/exams-repo.js';

const NEWEST = 1000;

/** One answer to an exercise, without its text, score or feedback. */
export interface AnswerRecord {
  exerciseId: string;
  topicIds: string[];
  answeredAt: string;
  /** UNDETERMINED is an answer that could not be read; its `correct` is false. */
  status: 'GRADED' | 'UNDETERMINED';
  correct: boolean;
  /** 0 is not measured. */
  durationSec: number;
  hintsUsed: number;
  /** Counts all the student's attempts at the exercise, also those without a verdict, as in `exercise.attempted`. */
  attemptNo: number;
  /** The student can open the exercise now: it is published, and not premium without access. */
  canOpen: boolean;
}

export type OpenMistake = Pick<AnswerRecord, 'exerciseId' | 'topicIds'>;

export interface AnswerHistory {
  /** The student's newest 1,000 exercise answers with a verdict, newest first. A database failure throws. */
  answers(userId: string): Promise<AnswerRecord[]>;
  /** Every exercise that `GET /exams/v1/mistakes` lists for the student, however old the answer. A database failure throws. */
  openMistakes(userId: string): Promise<OpenMistake[]>;
}

/**
 * Exams' reader for modules that may not read its tables (README §4.3): adaptive computes the insights from it (ADR-0063).
 * Runs on exams' own role; the user is a filter, as the system actor sees every row.
 */
export function createAnswerHistory(db: ModuleDb): AnswerHistory {
  return {
    async answers(userId) {
      const { rows } = await db.run({ kind: 'system' }, async (tx) =>
        tx.query<Omit<AnswerRecord, 'answeredAt'> & { answeredAt: Date }>(
          `select x.exercise_id as "exerciseId", b.topic_ids as "topicIds", x.created_at as "answeredAt", x.status, x.correct,
                  x.duration_sec as "durationSec", x.hints_used as "hintsUsed", x.attempt_no as "attemptNo",
                  ${CAN_OPEN} as "canOpen"
             from (select attempt_id, exercise_id, created_at, status, correct, duration_sec, hints_used,
                          row_number() over (partition by exercise_id order by created_at, attempt_id)::int as attempt_no
                     from exams.exercise_attempts where user_id = $1) x
             join exams.question_bank b on b.item_id = x.exercise_id
            where x.status in ('GRADED', 'UNDETERMINED')
            order by x.created_at desc, x.attempt_id desc limit $3`,
          [userId, await hasPremium(tx, userId), NEWEST],
        ),
      );
      return rows.map((r) => ({ ...r, answeredAt: r.answeredAt.toISOString() }));
    },
    async openMistakes(userId) {
      const { rows } = await db.run({ kind: 'system' }, async (tx) =>
        tx.query<OpenMistake>(
          `select x.exercise_id as "exerciseId", b.topic_ids as "topicIds"
             from exams.exercise_attempts x join exams.question_bank b on b.item_id = x.exercise_id where ${OPEN_MISTAKE}`,
          [userId, await hasPremium(tx, userId)],
        ),
      );
      return rows;
    },
  };
}
