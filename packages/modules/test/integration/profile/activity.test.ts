import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from './support.js';

const url = process.env['QMATH_TEST_DATABASE_URL'];
const MIGRATION = new URL('../../../../../supabase/migrations/20270102110000_profile_last_activity.sql', import.meta.url);

describe.skipIf(url === undefined)('profile last activity against Postgres', () => {
  // The rest is covered in supabase/tests/profile/last_activity.test.sql, which cannot read the migration file.
  it('the migration gives existing accounts its own date as their last activity', async () => {
    const { owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const a = await signIn(owner, Date.now(), 'prf03a-backfill');
      await owner.query(`update profile.users set last_active_at = '2020-01-01Z' where user_id = $1`, [a.uid]);
      await owner.query('drop function profile.record_activity(text)');
      await owner.query(readFileSync(MIGRATION, 'utf8'));
      const { rows } = await owner.query('select last_active_at = now() as shipped from profile.users where user_id = $1', [a.uid]);
      expect(rows).toEqual([{ shipped: true }]);
    } finally {
      await rollback();
    }
  }, 60_000);
});
