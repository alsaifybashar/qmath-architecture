import type { GdprParticipantModule } from '@qmath/contracts/events';
import { moduleSchema, type Sql } from './sql.js';

export interface PrivacyErasureResult {
  /** Rows deleted per table, for `gdpr.erasure.completed` (events.md §6.1). */
  deletedCounts: Record<string, number>;
}

/**
 * What every module holding user data implements for GDPR export and erasure (events.md §6). Both run inside the
 * consumer transaction of `user.export.requested` or `user.deleted`, on the module's own connection.
 */
export interface PrivacyParticipant {
  readonly module: GdprParticipantModule;
  /** The user's data in this module, written to `gdpr-exports/staging/{id}/{module}.json` by the caller. */
  export(tx: Sql, userId: string): Promise<Record<string, unknown>>;
  /**
   * Deletes the user's rows. Call `eraseEventTraces` in the same transaction, before writing
   * `gdpr.erasure.completed`: it deletes every outbox row naming the user, including unpublished ones.
   */
  erase(tx: Sql, userId: string): Promise<PrivacyErasureResult>;
}

/**
 * The event-plumbing part of an erasure: deletes the user's outbox rows (so a replay cannot resend them) and writes
 * the tombstone that makes consumers drop later events for the user. Rows written after it in the same transaction,
 * such as `gdpr.erasure.completed`, are kept. Returns the number of outbox rows deleted.
 */
export async function eraseEventTraces(tx: Sql, module: GdprParticipantModule, userId: string): Promise<number> {
  const schema = moduleSchema(module);
  const { rows } = await tx.query<{ n: number }>(`select ${schema}.erase_outbox($1) as n`, [userId]);
  await tx.query(
    `insert into ${schema}.tombstones (user_id) values ($1) on conflict (user_id) do update set erased_at = now()`,
    [userId],
  );
  return Number(rows[0]?.n ?? 0);
}
