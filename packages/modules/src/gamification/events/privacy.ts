import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const gone = async (tx: Sql, table: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (delete from gamification.${table} where user_id = $1 returning 1) select count(*)::int as n from gone`, [userId]))
    .rows[0]?.n ?? 0;

/**
 * Gamification's GDPR participation (events.md §6): the city with its placements, achievement progress and the points
 * ledger. `erase` leaves the outbox and the tombstone to the `user.deleted` handler.
 */
export const gamificationPrivacy: PrivacyParticipant = {
  module: 'gamification',

  async export(tx, userId) {
    const q = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'gamification',
      city: (await q('select level, population, build_points, created_at, updated_at from gamification.cities where user_id = $1'))[0] ?? null,
      placements: await q('select placement_id, building_type, x, y, created_at from gamification.placements where user_id = $1 order by placement_id'),
      achievements: await q('select achievement_id, progress, unlocked_at from gamification.achievements where user_id = $1 order by achievement_id'),
      ledger: await q('select entry_id, source, points, created_at from gamification.ledger where user_id = $1 order by entry_id'),
    };
  },

  async erase(tx, userId) {
    // Placements cascade from the city; delete them first so the receipt counts them.
    const placements = await gone(tx, 'placements', userId);
    return {
      deletedCounts: {
        placements,
        cities: await gone(tx, 'cities', userId),
        achievements: await gone(tx, 'achievements', userId),
        ledger: await gone(tx, 'ledger', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'gamification', userId),
      },
    };
  },
};
