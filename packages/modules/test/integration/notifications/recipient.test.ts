import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRecipientLookup } from '../../../src/profile/recipient/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { consumerFor, emailJobs, emptyQueues, ensureMigrations, event, expireVisibility, id, send } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const VERIFIED = id(201);
const ERASED = id(202);
const UNVERIFIED = id(203);
const NEW = id(204);

describe.skipIf(url === undefined)('notifications email through profile.recipient against Postgres', () => {
  it('sends to the verified address in the profile locale and drops erased, unverified and unknown students', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      // The local stack may predate this migration; CI applies every migration first.
      if ((await owner.query(`select to_regprocedure('profile.recipient(text)') as f`)).rows[0]?.f === null) {
        await owner.query(readFileSync(new URL('../../../../../supabase/migrations/20261220100000_profile_recipient.sql', import.meta.url), 'utf8'));
      }
      await emptyQueues(owner);
      for (const [uid, email, verified] of [
        [VERIFIED, 'student@example.test', true],
        [ERASED, 'erased@example.test', true],
        [UNVERIFIED, 'unverified@example.test', false],
        [NEW, 'new@example.test', true],
      ] as const) {
        const { rows } = await owner.query<{ id: string }>(
          `insert into auth.users (id, aud, role, email, email_confirmed_at) values (gen_random_uuid(), 'authenticated', 'authenticated', $1, $2) returning id`,
          [email, verified ? new Date() : null],
        );
        await owner.query('insert into profile.identity_map (auth_user_id, user_id) values ($1, $2)', [rows[0]?.id, uid]);
      }
      await owner.query(`insert into profile.users (user_id, locale) values ($1, 'en'), ($2, 'en')`, [VERIFIED, ERASED]);
      // Finalisation removes identity_map too; the erased copy alone must already stop the address.
      await owner.query('insert into profile.erased (user_id, erasure_request_id) values ($1, $2)', [ERASED, id(299)]);

      const { consume, sendEmail, sent } = consumerFor(dbFor('notifications'), { recipient: createRecipientLookup(dbFor('profile')) });
      for (const uid of [VERIFIED, ERASED, UNVERIFIED, NEW, id(205)]) await send(owner, event('payment.failed', { userId: uid }));
      await send(owner, event('user.created', { userId: VERIFIED }));
      // NEW has no profile row, so no stored language.
      for (const uid of [VERIFIED, NEW]) await send(owner, event('user.deletion.cancelled', { userId: uid }));
      await consume();
      expect(await emailJobs(owner)).toHaveLength(8);

      expect(await sendEmail()).toMatchObject({ read: 8, sent: 5, skipped: 3, failed: 0 });
      expect(sent.map((s) => [s.to[0], s.subject]).sort()).toEqual([
        ['new@example.test', 'Din betalning misslyckades'],
        ['new@example.test', 'Ditt Formla-konto raderas inte'],
        ['student@example.test', 'Welcome to Formla'],
        ['student@example.test', 'Your Formla account will not be deleted'],
        ['student@example.test', 'Your payment failed'],
      ]);
      expect(await emailJobs(owner)).toEqual([]);
    } finally {
      await rollback();
    }
  });

  it('keeps the job for a retry when the lookup fails', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      await ensureMigrations(owner);
      await emptyQueues(owner);
      const failing = createRecipientLookup({ run: () => Promise.reject(new Error('profile unavailable')), end: async () => undefined });
      const { consume, sendEmail, sent } = consumerFor(dbFor('notifications'), { recipient: failing });
      await send(owner, event('payment.failed', { userId: VERIFIED }));
      await consume();
      expect(await sendEmail()).toMatchObject({ read: 1, failed: 1, sent: 0 });
      expect(sent).toEqual([]);
      await expireVisibility(owner, 'notifications_email');
      expect(await emailJobs(owner)).toEqual([`payment.failed:${VERIFIED}`]);
    } finally {
      await rollback();
    }
  });
});
