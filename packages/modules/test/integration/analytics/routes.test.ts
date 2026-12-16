import { describe, expect, it } from 'vitest';
import { createModuleDb } from '../../../src/db.js';
import { contractErrors } from '../../../src/analytics/api/contract.test-helper.js';
import { analyticsMaintenance } from '../../../src/analytics/ops/index.js';
import { rolledBackAdminDb } from '../admin/rolled-back-db.js';
import { signIn } from '../profile/support.js';
import { analyticsApi, call } from './support.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres. Runs in a rolled-back transaction.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const NOW_MS = Date.now();
const TS = new Date(NOW_MS - 60_000).toISOString();
const NIL = '00000000-0000-0000-0000-000000000000';

const ev = (category: string, extra: object = {}) => ({ name: 'lesson.viewed', ts: TS, category, sessionId: 'sess-it', props: {}, ...extra });

describe.skipIf(url === undefined)('analytics ingest routes against Postgres', () => {
  it('stores consented events under a pseudonym only, contract-exact, with idempotency and the 64 KB limit', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { api, dropped } = analyticsApi(dbFor('analytics'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'anl09-ingest');
      await owner.query(
        `insert into analytics.consent (user_id, analytics, device_signals, policy_version, source_event_at) values ($1, true, false, 'it-1', now())`,
        [a.uid],
      );
      const t = a.token();
      const body = {
        events: [
          ev('essential', { props: { email: 'synthetic@example.invalid', note: 'mail synthetic@example.invalid', step: 2 } }),
          ev('analytics', { device: { w: 390 } }),
          ev('deviceSignals', { device: { w: 390 } }),
        ],
      };

      const first = await call(api.ingestEvents, '/events', { token: t, key: '01JTESTANA09KEY00000000001', body });
      expect(first).toMatchObject({ status: 202, body: { accepted: 2, dropped: 1 } });
      expect(contractErrors('IngestResult', first.body)).toEqual([]);
      expect(dropped('no_consent')).toBe(1);
      expect(await call(api.ingestEvents, '/events', { token: t, key: '01JTESTANA09KEY00000000001', body })).toEqual(first);
      await expect(
        call(api.ingestEvents, '/events', { token: t, key: '01JTESTANA09KEY00000000001', body: { events: [ev('essential')] } }),
      ).rejects.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });

      // Pseudonymous only: the qmathUserId appears in the mapping and the consent copy, never in a stored event.
      const { rows: mapping } = await owner.query<{ pseudo_id: string }>('select pseudo_id from analytics.pseudonyms where user_id = $1', [a.uid]);
      expect(mapping).toHaveLength(1);
      const stored = await owner.query(
        `select category, props, device, session_id from analytics.events_raw where pseudo_id = $1 order by category`,
        [mapping[0]?.pseudo_id],
      );
      expect(stored.rows).toEqual([
        { category: 'analytics', props: {}, device: null, session_id: 'sess-it' },
        { category: 'essential', props: { email: '[redacted]', note: 'mail [email]', step: 2 }, device: null, session_id: 'sess-it' },
      ]);
      const leaks = await owner.query(`select count(*)::int as n from analytics.events_raw e where e::text like '%' || $1 || '%'`, [a.uid]);
      expect(leaks.rows[0]).toEqual({ n: 0 });

      // 64 KB, not the 16 KB default: a ~60 KB batch is accepted, one byte past 64 KB is refused before parsing.
      const big = { events: Array.from({ length: 50 }, () => ev('essential', { props: { pad: 'p'.repeat(1150) } })) };
      expect(Buffer.byteLength(JSON.stringify(big))).toBeGreaterThan(16 * 1024);
      expect((await call(api.ingestEvents, '/events', { token: t, body: big })).body).toEqual({ accepted: 50, dropped: 0 });
      const over = JSON.stringify(big).replace('"pad":"', `"pad":"${'p'.repeat(64 * 1024 - JSON.stringify(big).length + 1)}`);
      expect(Buffer.byteLength(over)).toBe(64 * 1024 + 1);
      await expect(call(api.ingestEvents, '/events', { token: t, body: over })).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      await expect(call(api.ingestEvents, '/events', { token: t, body: { events: [ev('essential', { userId: a.uid })] } })).rejects.toMatchObject({
        code: 'VALIDATION_FAILED',
      });
      await expect(call(api.ingestEvents, '/events', { body })).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED' });
      await expect(call(api.ingestEvents, '/events', { token: a.token({ drop: ['qm:uid'] }), body })).rejects.toMatchObject({ status: 401 });
    } finally {
      await rollback();
    }
  });

  it('drops events over the per-user budget as rate_limited and still answers 202', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { api, dropped } = analyticsApi(dbFor('analytics'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'anl09-rate');
      const batch = { events: Array.from({ length: 50 }, () => ev('essential')) };
      const results = [];
      for (let i = 0; i < 7; i++) results.push((await call(api.ingestEvents, '/events', { token: a.token(), body: batch })).body);
      expect(results.at(-2)).toEqual({ accepted: 50, dropped: 0 });
      expect(results.at(-1)).toEqual({ accepted: 0, dropped: 50 });
      expect(dropped('rate_limited')).toBe(50);
      const n = await owner.query(
        `select count(*)::int as n from analytics.events_raw e join analytics.pseudonyms p using (pseudo_id) where p.user_id = $1`,
        [a.uid],
      );
      expect(n.rows[0]).toEqual({ n: 300 });
    } finally {
      await rollback();
    }
  });

  it('drops every event of a tombstoned user and creates no pseudonym for them', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { api, dropped } = analyticsApi(dbFor('analytics'), NOW_MS);
      const a = await signIn(owner, NOW_MS, 'anl09-tomb');
      await owner.query('insert into analytics.tombstones (user_id) values ($1)', [a.uid]);
      expect((await call(api.ingestEvents, '/events', { token: a.token(), body: { events: [ev('essential'), ev('essential')] } })).body).toEqual({
        accepted: 0,
        dropped: 2,
      });
      expect(dropped('no_consent')).toBe(2);
      expect((await owner.query('select 1 from analytics.pseudonyms where user_id = $1', [a.uid])).rows).toHaveLength(0);
    } finally {
      await rollback();
    }
  });

  it('stores anonymous essential events under the nil pseudonym, keeps release out and refuses identifiers', async () => {
    const { dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const { api, logs } = analyticsApi(dbFor('analytics'), NOW_MS);
      const name = 'anl09.vitals';
      const result = await call(api.ingestAnonymousEvents, '/anonymous-events', {
        body: { events: [{ name, ts: TS, props: { lcp: 1800, release: 'rel-anl09' } }, { name: 'bad name!', ts: TS, props: {} }] },
      });
      expect(result).toMatchObject({ status: 202, body: { accepted: 1, dropped: 1 } });
      expect(contractErrors('IngestResult', result.body)).toEqual([]);
      const { rows } = await owner.query('select pseudo_id, category, session_id, device, props from analytics.events_raw where name = $1', [name]);
      expect(rows).toEqual([{ pseudo_id: NIL, category: 'essential', session_id: null, device: null, props: { lcp: 1800 } }]);
      expect(logs).toContainEqual({ msg: 'client beacon', fields: { releases: 'rel-anl09', events: 2 } });
      await expect(
        call(api.ingestAnonymousEvents, '/anonymous-events', { body: { events: [{ name, ts: TS, props: {}, sessionId: 's' }] } }),
      ).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    } finally {
      await rollback();
    }
  });

  it('dependency outage: health answers 503 while ingest still answers 202 and drops everything', async () => {
    const down = createModuleDb('analytics', { connectionString: 'postgresql://qm_analytics:x@127.0.0.1:1/postgres' });
    try {
      const { api, logs } = analyticsApi(down, NOW_MS, analyticsMaintenance(down));
      await expect(call(api.getHealth, '/health')).rejects.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      const { owner, rollback } = await rolledBackAdminDb(url as string);
      try {
        const a = await signIn(owner, NOW_MS, 'anl09-outage');
        const events = { events: [ev('essential'), ev('analytics')] };
        expect(await call(api.ingestEvents, '/events', { token: a.token(), body: events })).toMatchObject({ status: 202, body: { accepted: 0, dropped: 2 } });
        expect(logs.map((l) => l.msg)).toContain('analytics consent lookup failed');
        const anon = await call(api.ingestAnonymousEvents, '/anonymous-events', { body: { events: [{ name: 'anl09.err', ts: TS, props: {} }] } });
        expect(anon).toMatchObject({ status: 202, body: { accepted: 0, dropped: 1 } });
        expect(logs.map((l) => l.msg)).toContain('analytics insert failed');
      } finally {
        await rollback();
      }
    } finally {
      await down.end();
    }
  });
});
