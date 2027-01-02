import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const gone = async (tx: Sql, table: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (delete from gamification.${table} where user_id = $1 returning 1) select count(*)::int as n from gone`, [userId]))
    .rows[0]?.n ?? 0;

/**
 * Gamification's GDPR participation (events.md §6, README §11.4): the city with its placements, achievement progress,
 * the points ledger, the islands, focus sessions, the goal, the study map's presence and choice, and stored idempotent responses. Runs as the system actor in the consumer transaction, so `userId`
 * comes from the event. Retention is the account's lifetime (README §11.5); `gamification.purge_retention` is the
 * backstop for tombstoned users and `platform.purge_idempotency_keys` expires the keys. `erase` does not touch the outbox
 * or the tombstone: the `user.deleted` handler does that through `eraseEventTraces`.
 */
export const gamificationPrivacy: PrivacyParticipant = {
  module: 'gamification',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'gamification',
      city: (await q('select level, population, build_points, created_at, updated_at from gamification.cities where user_id = $1'))[0] ?? null,
      placements: await q(
        'select placement_id, building_type, x, y, created_at, updated_at from gamification.placements where user_id = $1 order by placement_id',
      ),
      achievements: await q(
        'select achievement_id, progress, unlocked_at, created_at, updated_at from gamification.achievements where user_id = $1 order by achievement_id',
      ),
      islands: await q(
        `select to_char(week_start, 'YYYY-MM-DD') as week_start, biome, xp, xp_per_level, reviewed_at, created_at, updated_at
           from gamification.islands where user_id = $1 order by week_start`,
      ),
      focusSessions: await q(
        `select session_id, topic_id, started_at, ends_at, ended_at, minutes, to_char(earned_on, 'YYYY-MM-DD') as earned_on, created_at, updated_at
           from gamification.focus_sessions where user_id = $1 order by session_id`,
      ),
      goal: (await q('select daily_xp, created_at, updated_at from gamification.goals where user_id = $1'))[0] ?? null,
      presence: (await q('select course_id, campus, seen_at, created_at, updated_at from gamification.presence where user_id = $1'))[0] ?? null,
      campusSharing:
        (await q('select policy_version, granted_at, withdrawn_at, created_at, updated_at from gamification.campus_sharing where user_id = $1'))[0] ?? null,
      ledger: await q(`select entry_id, source, points, to_char(earned_on, 'YYYY-MM-DD') as earned_on, topic_ids, created_at from gamification.ledger where user_id = $1 order by entry_id`),
      idempotencyKeys: await q(
        'select scoped_key, status, result, created_at, expires_at from gamification.idempotency_keys where user_id = $1 order by created_at, scoped_key',
      ),
    };
  },

  /** Idempotent: a repeat deletes nothing and reports zeros. */
  async erase(tx, userId) {
    // Placements cascade from the city; delete them first so the receipt counts them.
    const placements = await gone(tx, 'placements', userId);
    return {
      deletedCounts: {
        placements,
        cities: await gone(tx, 'cities', userId),
        achievements: await gone(tx, 'achievements', userId),
        ledger: await gone(tx, 'ledger', userId),
        islands: await gone(tx, 'islands', userId),
        focus_sessions: await gone(tx, 'focus_sessions', userId),
        goals: await gone(tx, 'goals', userId),
        presence: await gone(tx, 'presence', userId),
        campus_sharing: await gone(tx, 'campus_sharing', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'gamification', userId),
      },
    };
  },
};
