import type { ModuleDb } from '../../db.js';
import type { Recipient } from '../../notifications/dispatcher/index.js';

/**
 * Profile's recipient lookup for the notifications email sender, on profile's own role: notifications never reads
 * profile tables or auth.users (README §4.3). Null when the student is erased, unknown or has no verified address, so
 * the job is dropped. A database failure throws, so the job is retried. The address is never logged.
 */
export function createRecipientLookup(db: ModuleDb): (userId: string) => Promise<Recipient> {
  return async (userId) => {
    const { rows } = await db.run({ kind: 'system' }, (tx) =>
      tx.query<{ email: string; locale: 'en' | 'sv' }>('select email, locale from profile.recipient($1)', [userId]),
    );
    const row = rows[0];
    return row ? { email: row.email, locale: row.locale } : null;
  };
}
