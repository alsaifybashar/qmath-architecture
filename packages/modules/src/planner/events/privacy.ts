import type { PrivacyParticipant, Sql } from '@qmath/events';
import { eraseIdempotencyKeys } from '../../idempotency.js';

const count = async (tx: Sql, sql: string, userId: string) =>
  (await tx.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*)::int as n from gone`, [userId])).rows[0]?.n ?? 0;

/**
 * Planner's GDPR participation (events.md §6): items with their reminders, habit days, the streak, iCal feed tokens and
 * a reminder pause and erasure cancellations. The export leaves out the feed token hash: it is a credential, not the student's data.
 */
export const plannerPrivacy: PrivacyParticipant = {
  module: 'planner',

  async export(tx, userId) {
    const rows = async (sql: string) => (await tx.query(sql, [userId])).rows;
    return {
      module: 'planner',
      items: await rows(
        `select i.item_id, i.type, i.title, i.due_at, i.course_id, i.completed_at, i.created_at,
                coalesce((select json_agg(json_build_object('offsetMin', r.offset_min, 'channels', r.channels, 'dueAt', r.due_at, 'firedAt', r.fired_at)
                                          order by r.due_at)
                            from planner.reminders r where r.item_id = i.item_id and r.user_id = i.user_id), '[]'::json) as reminders
           from planner.items i where i.user_id = $1 order by i.due_at`,
      ),
      habitDays: (await rows(`select to_char(day, 'YYYY-MM-DD') as day from planner.habit_days where user_id = $1 order by day`)).map(
        (r) => (r as { day: string }).day,
      ),
      streak:
        (await rows(`select current_days, longest_days, to_char(last_active_day, 'YYYY-MM-DD') as last_active_day from planner.streaks where user_id = $1`))[0] ??
        null,
      icalFeeds: await rows('select created_at, revoked_at from planner.ical_tokens where user_id = $1 order by created_at'),
    };
  },

  async erase(tx, userId) {
    return {
      deletedCounts: {
        reminders: await count(tx, 'delete from planner.reminders where user_id = $1', userId),
        items: await count(tx, 'delete from planner.items where user_id = $1', userId),
        habit_days: await count(tx, 'delete from planner.habit_days where user_id = $1', userId),
        streaks: await count(tx, 'delete from planner.streaks where user_id = $1', userId),
        ical_tokens: await count(tx, 'delete from planner.ical_tokens where user_id = $1', userId),
        reminder_pauses: await count(tx, 'delete from planner.reminder_pauses where user_id = $1', userId),
        erasure_cancellations: await count(tx, 'delete from planner.erasure_cancellations where user_id = $1', userId),
        idempotency_keys: await eraseIdempotencyKeys(tx, 'planner', userId),
      },
    };
  },
};
