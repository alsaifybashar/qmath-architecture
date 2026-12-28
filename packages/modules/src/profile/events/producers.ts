import { buildEnvelope, writeOutbox } from '@qmath/events';
import type { EnvelopeContext, Sql } from '@qmath/events';
import type { DetailType, EventData } from '@qmath/contracts/events';

export type ProfileDetailType = Extract<
  DetailType,
  | 'user.created'
  | 'user.updated'
  | 'user.consent.changed'
  | 'user.suspended'
  | 'user.reinstated'
  | 'user.deletion.requested'
  | 'user.deletion.cancelled'
  | 'user.deleted'
  | 'user.erasure.finalized'
  | 'user.export.requested'
  | 'user.export.ready'
  | 'user.inactivity.warned'
>;

/**
 * Writes a profile event to `profile.outbox` on `tx`, validated against the contract. `tx` must be the transaction of
 * the state change the event reports (ADR-0010).
 */
export function emitProfileEvent<K extends ProfileDetailType>(tx: Sql, detailType: K, data: EventData<K>, ctx: EnvelopeContext): Promise<string> {
  return writeOutbox(tx, 'profile', buildEnvelope('profile', detailType, data, ctx));
}
