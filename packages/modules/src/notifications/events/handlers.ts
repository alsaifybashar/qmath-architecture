import { eraseEventTraces } from '@qmath/events';
import type { ConsumedEvent, EventHandlers, HandlerContext, Sql } from '@qmath/events';
import type { DetailType } from '@qmath/contracts/events';
import { applyConfigDeployed } from '../../maintenance.js';
import { lockErasureState } from '../dispatcher/erasure.js';
import { notificationsPrivacy } from './privacy.js';
import { emitErasureCompleted, emitExportPartReady } from './producers.js';

/** Writes one object to the private `gdpr-exports` Storage bucket, replacing any object at `key`. */
export type WriteExportPart = (key: string, body: string) => Promise<void>;

/** A preference switch in `notifications.preferences`. */
export type NotificationKind = 'reminders' | 'digest' | 'achievements' | 'examResults' | 'billing' | 'product';

/** One notification to deliver, built from the event that triggered it. Carries the event's IDs only, never text. */
export interface Notification<K extends DetailType = DetailType> {
  /** Null for the ops email (`ai.spend.threshold.crossed`), which goes to the on-call address, not a student. */
  userId: string | null;
  /** The switch that gates email for this notification; null for account and service messages that always go out. */
  kind: NotificationKind | null;
  detailType: K;
  event: ConsumedEvent<K>;
}

/**
 * Hands a notification to the dispatcher (NTF-03), which renders the bilingual template for `detailType`, writes the
 * inbox row and sends email per preferences and suppressions. It runs inside the consumer transaction, so inbox rows
 * commit with the processed mark; an email call must use an idempotency key derived from `event.meta.eventId`.
 */
export type Notify = (tx: Sql, notification: Notification) => Promise<void>;

const cause = (meta: { correlationId: string; eventId: string }) => ({ correlationId: meta.correlationId, causationId: meta.eventId });

/**
 * The handlers for the detail-types notifications consumes from `notifications_events` (events.md §3). Each runs in the
 * transaction `drainQueue` opened, as the system actor. Replays never notify: inbox rows and email are side effects
 * (README §5.8), but consent, erasure and maintenance state still apply.
 */
export function notificationsEventHandlers(deps: { notify: Notify; writeExportPart: WriteExportPart }): EventHandlers {
  const notify =
    <K extends DetailType>(kind: NotificationKind | null, when: (event: ConsumedEvent<K>) => boolean = () => true) =>
    async (event: ConsumedEvent<K>, { tx, sideEffects }: HandlerContext) => {
      if (!sideEffects || !when(event)) return;
      const userId = (event.data as { userId?: string }).userId ?? null;
      await deps.notify(tx, { userId, kind, detailType: event.detailType, event } as Notification);
    };

  // events.md §6.1: the two events arrive in any order. Each is kept, also from a replay, and mailed the first time it
  // is seen; the email sender then drops a mail that a later event has made untrue.
  const erasure =
    <K extends 'user.deletion.requested' | 'user.deletion.cancelled'>(kind: 'requested' | 'cancelled') =>
    async (event: ConsumedEvent<K>, ctx: HandlerContext) => {
      const { userId, erasureRequestId } = event.data;
      await lockErasureState(ctx.tx, userId);
      const { rows } = await ctx.tx.query(
        `insert into notifications.erasure_events (user_id, tenant_id, erasure_request_id, kind, event_at) values ($1, $2, $3, $4, $5)
         on conflict do nothing returning 1`,
        [userId, event.meta.tenantId, erasureRequestId, kind, event.meta.occurredAt],
      );
      if (rows.length > 0) await notify<K>(null)(event, ctx);
    };

  return {
    'user.created': notify(null),
    // Locale, timezone and display name live in profile; the dispatcher reads them through profile's interface at send
    // time, so there is no copy to update.
    'user.updated': async () => undefined,
    'user.suspended': notify(null),
    'user.deletion.requested': erasure('requested'),
    'user.deletion.cancelled': erasure('cancelled'),
    'user.export.ready': notify(null),
    'user.inactivity.warned': notify(null),
    'planner.reminder.due': (event, ctx) => notify<'planner.reminder.due'>(event.data.kind === 'digest' ? 'digest' : 'reminders')(event, ctx),
    'study.streak.at-risk': notify('reminders'),
    // The subscription already filters to data.final = true; a provisional result must never reach the student.
    'exam.graded': notify('examResults', (e) => e.data.final),
    'achievement.unlocked': notify('achievements'),
    'city.level.changed': notify('achievements'),
    'recommendation.updated': notify('digest'),
    'ai.quota.exceeded': notify(null),
    'ai.spend.threshold.crossed': notify(null),
    'subscription.changed': notify('billing'),
    'payment.failed': notify('billing'),
    'refund.issued': notify('billing'),

    // The module's marketing-consent copy, guarded by the event time so a late grant never overrides a withdrawal.
    'user.consent.changed': async (event, { tx }) => {
      await tx.query(
        `insert into notifications.preferences as p (user_id, marketing_consent, marketing_consent_at) values ($1, $2, $3)
         on conflict (user_id) do update set marketing_consent = excluded.marketing_consent, marketing_consent_at = excluded.marketing_consent_at
         where p.marketing_consent_at is null or p.marketing_consent_at < excluded.marketing_consent_at`,
        [event.data.userId, event.data.marketingEmail, event.meta.occurredAt],
      );
    },

    'user.deleted': async (event, { tx }) => {
      const { userId, erasureRequestId } = event.data;
      const { deletedCounts } = await notificationsPrivacy.erase(tx, userId);
      const outbox = await eraseEventTraces(tx, 'notifications', userId);
      await emitErasureCompleted(tx, { erasureRequestId, userId, deletedCounts: { ...deletedCounts, outbox } }, cause(event.meta));
    },

    // A replay skips the Storage write: replaying an old request would leave an orphaned copy of the user's data.
    'user.export.requested': async (event, { tx, sideEffects }) => {
      if (!sideEffects) return;
      const { exportRequestId, userId } = event.data;
      const body = JSON.stringify(await notificationsPrivacy.export(tx, userId));
      const s3Key = `staging/${exportRequestId}/notifications.json`;
      await deps.writeExportPart(s3Key, body);
      await emitExportPartReady(tx, { exportRequestId, s3Key, bytes: Buffer.byteLength(body) }, cause(event.meta));
    },

    'config.deployed': (event, { tx }) => applyConfigDeployed(tx, 'notifications', event.data, event.meta.occurredAt),
  };
}
