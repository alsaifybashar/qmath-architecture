import type { ModuleDb } from '../../db.js';

/** Mastery below this is a weak topic (as the dashboard's weaknesses, domain/learner.ts). */
const WEAK = 0.4;

export interface WeakTopics {
  /** The topics of a course where the student's mastery is below 0.4, weakest first. A database failure throws. */
  weakTopicIds(userId: string, courseId: string): Promise<string[]>;
}

/**
 * Adaptive's reader for modules that may not read its tables (README §4.3): exams reads the weak topics once at the start of
 * a practice exam. Runs on adaptive's own role; the user is a filter, as the system actor sees every row.
 */
export function createWeakTopics(db: ModuleDb): WeakTopics {
  return {
    async weakTopicIds(userId, courseId) {
      const { rows } = await db.run({ kind: 'system' }, (tx) =>
        tx.query<{ topic_id: string }>(
          `select topic_id from adaptive.mastery where user_id = $1 and course_id = $2 and mastery < $3::numeric
            order by mastery, topic_id`,
          [userId, courseId, WEAK],
        ),
      );
      return rows.map((r) => r.topic_id);
    },
  };
}
