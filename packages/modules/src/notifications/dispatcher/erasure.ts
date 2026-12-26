import type { Sql } from '@qmath/events';

/** The consumer and the email sender take turns per student, so no erasure mail is on its way while a cancellation is stored. */
export const lockErasureState = (tx: Sql, userId: string) =>
  tx.query(`select pg_advisory_xact_lock(hashtextextended('notifications-erasure:' || $1, 0))`, [userId]);

/**
 * When an erasure mail is no longer true (events.md §6.1). A student has one open erasure at a time, so a request is
 * over once it is cancelled or anything newer happened. "The account stays" is wrong while a newer request is open.
 */
const STALE: Record<string, string> = {
  'user.deletion.requested': `select 1 from notifications.erasure_events e where e.user_id = $1
     and ((e.erasure_request_id = $2 and e.kind = 'cancelled') or (e.erasure_request_id <> $2 and e.event_at > $3::timestamptz)) limit 1`,
  'user.deletion.cancelled': `select 1 from notifications.erasure_events r where r.user_id = $1
     and r.kind = 'requested' and r.erasure_request_id <> $2 and r.event_at >= $3::timestamptz
     and not exists (select 1 from notifications.erasure_events c
                      where c.user_id = r.user_id and c.erasure_request_id = r.erasure_request_id and c.kind = 'cancelled') limit 1`,
};

/** Checked just before the send, which can be long after the event was handled. Holds the student's lock until `tx` ends. */
export async function isStaleErasureMail(tx: Sql, userId: string, job: { detailType: string; occurredAt: string; data?: unknown }): Promise<boolean> {
  const sql = STALE[job.detailType];
  if (sql === undefined) return false;
  await lockErasureState(tx, userId);
  return (await tx.query(sql, [userId, (job.data as { erasureRequestId: string }).erasureRequestId, job.occurredAt])).rows.length > 0;
}
