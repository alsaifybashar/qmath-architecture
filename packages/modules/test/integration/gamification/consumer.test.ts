import { eventFixtures } from '@qmath/contracts/events';
import { assertPublishable, signConsumerToken } from '@qmath/events';
import { describe, expect, it } from 'vitest';
import { createCityEngine } from '../../../src/gamification/engine/index.js';
import { createGamificationConsumer } from '../../../src/gamification/events/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const SECRET = 'current-secret-for-tests-0123456789';
const USER = '01JTESTGAMENG1NEVSER000001';

describe.skipIf(url === undefined)('gamification consumer with the city engine, against Postgres as qm_gamification', () => {
  it('a lesson.completed on gamification_events credits the ledger, grows the city and emits achievement.unlocked once', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const f = eventFixtures['lesson.completed'];
      const envelope = { source: 'qmath.content', 'detail-type': 'lesson.completed', meta: { ...f.meta, eventId: '01JTESTGAMENG1NEEVENT00001' }, data: { ...f.data, userId: USER } };
      const send = () => owner.query(`select pgmq.send('gamification_events', $1::jsonb)`, [JSON.stringify(envelope)]);
      const consumer = createGamificationConsumer({
        db: dbFor('gamification'),
        secrets: () => ({ current: SECRET }),
        writeExportPart: async () => undefined,
        engine: createCityEngine(),
      });
      const drain = () =>
        consumer(new Request('https://example.test/', { method: 'POST', headers: { authorization: `Bearer ${signConsumerToken('gamification', SECRET, Date.now() / 1000)}` } }));
      const state = async () => ({
        ledger: (await owner.query('select source, points from gamification.ledger where user_id = $1 order by source', [USER])).rows,
        city: (await owner.query('select population, build_points from gamification.cities where user_id = $1', [USER])).rows,
        unlocked: (await owner.query<{ envelope: unknown }>(`select envelope from gamification.outbox where detail_type = 'achievement.unlocked' and envelope -> 'data' ->> 'userId' = $1`, [USER])).rows.map(
          (r) => assertPublishable('gamification', r.envelope).data,
        ),
      });

      await send();
      expect((await drain()).body).toMatchObject({ handled: 1, failed: 0 });
      const first = await state();
      expect(first.ledger.map((r) => r.source)).toEqual(['achievement.unlocked', 'lesson.completed']);
      expect(first.city).toHaveLength(1);
      expect(first.unlocked).toEqual([expect.objectContaining({ userId: USER, category: 'LESSONS' })]);

      // A redelivery (as after a dead-letter re-drive) changes nothing.
      await send();
      expect((await drain()).body).toMatchObject({ duplicate: 1, failed: 0 });
      expect(await state()).toEqual(first);
    } finally {
      await rollback();
    }
  });
});
