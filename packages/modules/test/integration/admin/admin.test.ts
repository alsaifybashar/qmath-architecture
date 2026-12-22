import { eventFixtures } from '@qmath/contracts/events';
import { assertPublishable, REPLAY_HEADER, signConsumerToken } from '@qmath/events';
import { createIdempotencyRunner, problems, ulid } from '@qmath/server';
import type pg from 'pg';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createModuleDb, type ModuleDb } from '../../../src/db.js';
import { pgIdempotencyStore } from '../../../src/idempotency.js';
import { createAdminApi, createWithAdmin, unavailableHealthPorts } from '../../../src/admin/index.js';
import { createTutorAdmin } from '../../../src/tutor/admin/index.js';
import { createContentAdmin } from '../../../src/content/admin/index.js';
import { createCmsHandlers } from '../../../src/content/admin/http.js';
import { createAdminConsumer } from '../../../src/admin/events/index.js';
import { adminMaintenance, reportAdminQueueMetrics } from '../../../src/admin/ops/index.js';
import type { Metrics } from '@qmath/server/obs';
import type { AdminSignal } from '../../../src/admin/events/index.js';
import type { AiSpendPort } from '../../../src/admin/domain/ports/index.js';
import { adminClaims, invoke, NOW, req } from '../../../src/admin/api/admin.test-helper.js';
import { contractErrors, rolledBackAdminDb } from './rolled-back-db.js';

// QMATH_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres (the owner, for fixtures).
// Every test runs in one transaction that is rolled back, so the shared database keeps no rows.
const url = process.env['QMATH_TEST_DATABASE_URL'];
const ORIGIN = 'https://admin.qmath.invalid';
const SECRET = 'current-secret-for-tests-0123456789';

interface Ctx {
  db: ModuleDb;
  /** qm_admin_consumer, the role web runs the consumer and queue metrics as (D-01). */
  consumerDb: ModuleDb;
  contentDb: ModuleDb;
  tutorDb: ModuleDb;
  owner: pg.Client;
  rollback: () => Promise<void>;
  users: { super: string; auditor: string; support: string; none: string };
  flagKey: string;
  jobId: string;
  published: unknown[];
}

function api(ctx: Ctx, opts: { db?: ModuleDb; aiSpend?: AiSpendPort } = {}) {
  const db = opts.db ?? ctx.db;
  const tokens: Record<string, ReturnType<typeof adminClaims>> = {
    super: adminClaims({ 'qm:uid': ctx.users.super }),
    auditor: adminClaims({ 'qm:uid': ctx.users.auditor }),
    support: adminClaims({ 'qm:uid': ctx.users.support }),
    none: adminClaims({ 'qm:uid': ctx.users.none }),
    aal1: adminClaims({ 'qm:uid': ctx.users.super, aal: 'aal1' }),
  };
  return createAdminApi({
    db,
    verifyToken: async (token) => {
      const claims = token === undefined ? undefined : tokens[token];
      if (claims === undefined) throw problems.unauthenticated();
      return claims;
    },
    idempotency: createIdempotencyRunner({ store: pgIdempotencyStore(db, 'admin') }),
    allowedOrigins: [ORIGIN],
    healthPorts: unavailableHealthPorts,
    aiSpend: opts.aiSpend ?? { monthToDate: async () => ({ spent: 12.5, cap: 100 }) },
    publishClientConfig: async (config) => void ctx.published.push(config),
    now: () => NOW,
    log: () => undefined,
  });
}

const put = (path: string, token: string, body: unknown, key?: string) =>
  new Request(`${ORIGIN}/api/admin${path}`, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(key ? { 'idempotency-key': key } : {}) },
    body: JSON.stringify(body),
  });

async function auditRows(ctx: Ctx, actor: string) {
  const { rows } = await ctx.owner.query<{ phase: string; action: string; result: string | null }>(
    'select phase, action, result from admin.audit_log where actor_user_id = $1 order by seq',
    [actor],
  );
  return rows;
}

async function configDeployed(ctx: Ctx) {
  const { rows } = await ctx.owner.query<{ envelope: unknown }>(
    "select envelope from admin.outbox where detail_type = 'config.deployed' and envelope -> 'meta' ->> 'correlationId' = 'corr-12345678'",
  );
  return rows.map((r) => assertPublishable('admin', r.envelope));
}

describe.skipIf(url === undefined)('admin routes and events against Postgres', () => {
  let ctx: Ctx;

  beforeEach(async () => {
    const { db, dbFor, owner, rollback } = await rolledBackAdminDb(url as string);
    try {
      const users = { super: ulid(), auditor: ulid(), support: ulid(), none: ulid() };
      const flagKey = `it-${Date.now()}`;
      const jobId = ulid();
      await owner.query(
        `insert into admin.admins (admin_id, user_id, roles) values
          ($1, $2, '{admin-super}'), ($3, $4, '{auditor}'), ($5, $6, '{admin-support}')`,
        [ulid(), users.super, ulid(), users.auditor, ulid(), users.support],
      );
      await owner.query('insert into admin.flags (flag_id, key, enabled) values ($1, $2, false)', [ulid(), flagKey]);
      await owner.query(
        `insert into admin.jobs (job_id, kind, status, requested_by, request_id) values ($1, 'replay', 'SUCCEEDED', $2, $3)`,
        [jobId, users.super, ulid()],
      );
      await owner.query(
        `insert into admin.cost_snapshots (snapshot_id, period_date, source, scope, amount_usd)
         values ($1, '2026-12-05', 'other', 'total', 1.5) on conflict do nothing`,
        [ulid()],
      );
      ctx = { db, consumerDb: dbFor('admin', 'qm_admin_consumer'), contentDb: dbFor('content'), tutorDb: dbFor('tutor'), owner, rollback, users, flagKey, jobId, published: [] };
    } catch (error) {
      await rollback();
      throw error;
    }
  });

  afterEach(async () => ctx.rollback());

  it('GET /v1/me answers the contract shape and writes the intent and outcome audit rows', async () => {
    const res = await invoke(api(ctx).me, req('/v1/me', { token: 'super' }));
    expect(res.status).toBe(200);
    expect(contractErrors('AdminIdentity', res.body)).toEqual([]);
    expect(await auditRows(ctx, ctx.users.super)).toEqual([
      { phase: 'intent', action: 'admin.me.view', result: null },
      { phase: 'outcome', action: 'admin.me.view', result: 'SUCCESS' },
    ]);
  });

  it('refuses a caller without an admins row (403), an aal1 session (401 STEP_UP_REQUIRED) and no token (401)', async () => {
    expect((await invoke(api(ctx).me, req('/v1/me', { token: 'none' }))).status).toBe(403);
    expect(await invoke(api(ctx).me, req('/v1/me', { token: 'aal1' }))).toMatchObject({ status: 401, code: 'STEP_UP_REQUIRED' });
    expect((await invoke(api(ctx).me, req('/v1/me'))).status).toBe(401);
  });

  it('GET /v1/jobs/{jobId} returns the own job and 404 for an unknown one', async () => {
    const a = api(ctx);
    const res = await invoke(a.job, req(`/v1/jobs/${ctx.jobId}`, { token: 'super' }), { params: Promise.resolve({ jobId: ctx.jobId }) });
    expect(res.status).toBe(200);
    expect(contractErrors('Job', res.body)).toEqual([]);
    const missing = ulid();
    expect((await invoke(a.job, req(`/v1/jobs/${missing}`, { token: 'super' }), { params: Promise.resolve({ jobId: missing }) })).status).toBe(404);
  });

  it('GET /v1/audit is for auditors only and pages the audit log', async () => {
    const a = api(ctx);
    expect((await invoke(a.audit, req('/v1/audit', { token: 'support' }))).status).toBe(403);
    await invoke(a.me, req('/v1/me', { token: 'super' }));
    const res = await invoke(a.audit, req(`/v1/audit?actor=${ctx.users.super}&limit=5`, { token: 'auditor' }));
    expect(res.status).toBe(200);
    expect(contractErrors('AuditPage', res.body)).toEqual([]);
    expect((res.body as { items: unknown[] }).items.length).toBeGreaterThanOrEqual(2);
  });

  it('GET /v1/health answers with every source unknown when no port is implemented', async () => {
    const res = await invoke(api(ctx).health, req('/v1/health', { token: 'support' }));
    expect(res.status).toBe(200);
    expect(contractErrors('AdminHealth', res.body)).toEqual([]);
  });

  it('PUT /v1/flags/{flagKey} sets the flag, emits config.deployed in the same transaction and replays by Idempotency-Key', async () => {
    const a = api(ctx);
    const args = { params: Promise.resolve({ flagKey: ctx.flagKey }) };
    const key = ulid();
    const first = await invoke(a.putFlag, put(`/v1/flags/${ctx.flagKey}`, 'super', { enabled: true }, key), args);
    expect(first.status).toBe(200);
    expect(contractErrors('Flag', first.body)).toEqual([]);
    expect(first.body).toMatchObject({ flagKey: ctx.flagKey, enabled: true });
    const again = await invoke(a.putFlag, put(`/v1/flags/${ctx.flagKey}`, 'super', { enabled: true }, key), { params: Promise.resolve({ flagKey: ctx.flagKey }) });
    expect(again).toEqual(first);
    const reused = await invoke(a.putFlag, put(`/v1/flags/${ctx.flagKey}`, 'super', { enabled: false }, key), { params: Promise.resolve({ flagKey: ctx.flagKey }) });
    expect(reused.code).toBe('IDEMPOTENCY_KEY_REUSED');

    const events = await configDeployed(ctx);
    expect(events).toHaveLength(1);
    expect(events[0]?.data).toMatchObject({ profile: 'feature-flags' });
    expect(ctx.published).toHaveLength(1);

    const list = await invoke(a.listFlags, req('/v1/flags', { token: 'super' }));
    expect(contractErrors('FlagList', list.body)).toEqual([]);
    expect((list.body as { items: { flagKey: string; enabled: boolean }[] }).items).toContainEqual(expect.objectContaining({ flagKey: ctx.flagKey, enabled: true }));
  });

  it('PUT /v1/flags needs admin-super and answers 404 for an unknown flag', async () => {
    const a = api(ctx);
    expect((await invoke(a.putFlag, put('/v1/flags/x', 'support', { enabled: true }), { params: Promise.resolve({ flagKey: 'x' }) })).status).toBe(403);
    const missing = await invoke(a.putFlag, put('/v1/flags/it-missing-flag', 'super', { enabled: true }), { params: Promise.resolve({ flagKey: 'it-missing-flag' }) });
    expect(missing.status).toBe(404);
    expect(await configDeployed(ctx)).toEqual([]);
  });

  it('PUT /v1/maintenance/{module} turns a module off with config.deployed naming it, and GET lists it', async () => {
    const a = api(ctx);
    const res = await invoke(a.putMaintenance, put('/v1/maintenance/gamification', 'super', { enabled: true, message_en: 'Back soon', message_sv: 'Snart tillbaka' }), {
      params: Promise.resolve({ module: 'gamification' }),
    });
    expect(res.status).toBe(200);
    expect(contractErrors('MaintenanceState', res.body)).toEqual([]);
    const [event] = await configDeployed(ctx);
    expect(event?.data).toMatchObject({ profile: 'maintenance' });
    expect((event?.data as { modulesInMaintenance: string[] }).modulesInMaintenance).toContain('gamification');

    const list = await invoke(a.listMaintenance, req('/v1/maintenance', { token: 'support' }));
    expect(contractErrors('MaintenanceList', list.body)).toEqual([]);
    expect((list.body as { items: { module: string; enabled: boolean }[] }).items).toContainEqual(expect.objectContaining({ module: 'gamification', enabled: true }));
  });

  it('GET /v1/costs sums the month-to-date snapshots with the AI spend from the tutor port', async () => {
    const at = [new Date(NOW).toISOString()];
    const month = `date_trunc('month', $1::timestamptz)::date`;
    await ctx.owner.query(`delete from tutor.reservations where month = ${month}`, at);
    await ctx.owner.query(`delete from tutor.spend_pools where month = ${month}`, at);
    const costs = async () => {
      // Read first: this harness has one connection, and the route reads both modules in parallel.
      const spend = await createTutorAdmin({ db: ctx.tutorDb }).monthToDate(new Date(NOW));
      return invoke(api(ctx, { aiSpend: { monthToDate: async () => spend } }).costs, req('/v1/costs', { token: 'super' }));
    };
    // The tutor has never run this month, as while it is off at launch.
    expect(await costs()).toMatchObject({ status: 200, body: { aiSpend: { spent: 0, cap: 0 } } });

    await ctx.owner.query(
      `insert into tutor.ai_limits (version, global_cap_micros, free_pool_micros, paid_pool_micros, reason, created_by)
       select coalesce(max(version), 0) + 1, 100000000, 50000000, 50000000, 'test', 'ai-cap-recompute' from tutor.ai_limits`,
    );
    await ctx.owner.query(
      `insert into tutor.spend_pools (month, tier, cap_micros, spent_micros, limits_version) select ${month}, t.tier, 50000000, 6250000, (select max(version) from tutor.ai_limits) from unnest(array['free', 'paid']) as t(tier)`,
      at,
    );
    const res = await costs();
    expect(res.status).toBe(200);
    expect(contractErrors('Costs', res.body)).toEqual([]);
    expect(res.body).toMatchObject({ aiSpend: { spent: 12.5, cap: 100 } });
  });

  describe('dependency outage', () => {
    it('GET /v1/costs answers 503 DEPENDENCY_UNAVAILABLE when the tutor spend port is down, and audits the failure', async () => {
      const down = createTutorAdmin({ db: createModuleDb('tutor', { connectionString: 'postgresql://nobody:x@127.0.0.1:1/none' }) });
      const res = await invoke(api(ctx, { aiSpend: down }).costs, req('/v1/costs', { token: 'super' }));
      expect(res).toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      expect((await auditRows(ctx, ctx.users.super)).at(-1)).toEqual({ phase: 'outcome', action: 'costs.view', result: 'FAILURE' });
    });

    it('answers 503 DEPENDENCY_UNAVAILABLE when Postgres is unreachable', async () => {
      const unreachable = createModuleDb('admin', { connectionString: 'postgresql://nobody:x@127.0.0.1:1/none' });
      try {
        const res = await invoke(api(ctx, { db: unreachable }).me, req('/v1/me', { token: 'super' }));
        expect(res).toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
      } finally {
        await unreachable.end();
      }
    });
  });

  describe('POST /api/internal/consumers/admin', () => {
    const CONSUMED = ['ai.spend.threshold.crossed', 'ai.circuit.changed', 'user.erasure.finalized', 'config.deployed'] as const;
    const SOURCE = { 'ai.spend.threshold.crossed': 'qmath.tutor', 'ai.circuit.changed': 'qmath.tutor', 'user.erasure.finalized': 'qmath.profile', 'config.deployed': 'qmath.admin' };

    async function enqueue(type: (typeof CONSUMED)[number], eventId: string, replay = false) {
      const fixture = eventFixtures[type];
      const message = { source: SOURCE[type], 'detail-type': type, meta: { ...fixture.meta, eventId }, data: fixture.data };
      await ctx.owner.query('select pgmq.send($1, $2::jsonb, $3::jsonb)', [
        'admin_events',
        JSON.stringify(message),
        JSON.stringify(replay ? { [REPLAY_HEADER]: 'it-replay' } : {}),
      ]);
    }

    function consumer(signals: { signal: AdminSignal; eventId: string }[]) {
      return createAdminConsumer({ db: ctx.consumerDb, secrets: () => ({ current: SECRET }), signal: (_level, signal, eventId) => void signals.push({ signal, eventId }) });
    }
    const post = () =>
      new Request('https://admin.qmath.invalid/api/internal/consumers/admin', {
        method: 'POST',
        headers: { authorization: `Bearer ${signConsumerToken('admin', SECRET, Date.now() / 1000)}` },
      });

    it('handles every consumed event once, signals by eventId, and skips the signal for a replay', async () => {
      const ids = Object.fromEntries(CONSUMED.map((t) => [t, ulid()])) as Record<(typeof CONSUMED)[number], string>;
      for (const t of CONSUMED) await enqueue(t, ids[t]);
      const replayId = ulid();
      await enqueue('ai.circuit.changed', replayId, true);

      const signals: { signal: AdminSignal; eventId: string }[] = [];
      expect((await consumer(signals)(post())).status).toBe(200);
      const mine = signals.filter((s) => Object.values(ids).includes(s.eventId) || s.eventId === replayId);
      expect(mine.map((s) => s.signal.signal).sort()).toEqual(['ai-circuit', 'ai-spend-threshold', 'config-deployed', 'erasure-finalized']);
      expect(JSON.stringify(mine)).not.toContain(eventFixtures['user.erasure.finalized'].data.userId);

      const { rows } = await ctx.owner.query('select event_id from admin.processed_events where event_id = any($1)', [[...Object.values(ids), replayId]]);
      expect(rows).toHaveLength(5);

      await enqueue('ai.circuit.changed', ids['ai.circuit.changed']);
      const again: { signal: AdminSignal; eventId: string }[] = [];
      await consumer(again)(post());
      expect(again.filter((s) => s.eventId === ids['ai.circuit.changed'])).toEqual([]);
    });

    it('completes a CMS publish job on content.published with audit outcome SUCCESS, once (ADR-0045)', { timeout: 60_000 }, async () => {
      const reviewer = ulid();
      await ctx.owner.query(`insert into admin.admins (admin_id, user_id, roles) values ($1, $2, '{cms-reviewer}')`, [ulid(), reviewer]);
      const cms = createContentAdmin(ctx.contentDb);
      const author = { adminId: ulid(), groups: ['cms-editor' as const] };
      const { courseId } = await cms.createCourse(author, { title: { en: 'Synthetic course', sv: 'Syntetisk kurs' } });
      const { templateId } = await cms.createExamTemplate(author, courseId, {
        title: { en: 'Final exam', sv: 'Sluttenta' }, durationSec: 1800, questionCount: 5, passRatio: 0.6, selection: { types: ['tf'] },
      });
      await cms.submitVersion(author, templateId, 1);
      await cms.approveVersion({ adminId: reviewer, groups: ['cms-reviewer'] }, templateId, 1);

      const withAdmin = createWithAdmin({ db: ctx.db, verifyToken: async () => adminClaims({ 'qm:uid': reviewer }), now: () => NOW, log: () => undefined });
      const publish = new Request(`${ORIGIN}/api/admin/v1/cms/items/${templateId}/versions/1/publish`, { method: 'POST', headers: { authorization: 'Bearer r' } });
      const res = await invoke(createCmsHandlers(withAdmin, cms).publishCmsItemVersion, publish, { params: Promise.resolve({ itemId: templateId, version: '1' }) });
      expect(res.status).toBe(202);
      const { jobId } = res.body as { jobId: string };
      const { rows: [content] } = await ctx.owner.query<{ id: string }>('select id from content.publish_jobs where item_id = $1', [templateId]);
      const { rows: [job] } = await ctx.owner.query<{ request_id: string }>('select request_id from admin.jobs where job_id = $1', [jobId]);

      const message = (eventId: string) => ({
        source: 'qmath.content',
        'detail-type': 'content.published',
        meta: { ...eventFixtures['content.published'].meta, eventId },
        data: { ...eventFixtures['content.published'].data, publishJobId: content?.id },
      });
      await ctx.owner.query("select pgmq.send('admin_events', $1::jsonb)", [JSON.stringify(message(ulid()))]);
      await ctx.owner.query("select pgmq.send('admin_events', $1::jsonb)", [JSON.stringify(message(ulid()))]);
      expect((await consumer([])(post())).status).toBe(200);

      expect((await ctx.owner.query('select status from admin.jobs where job_id = $1', [jobId])).rows).toEqual([{ status: 'SUCCEEDED' }]);
      const outcomes = () => ctx.owner.query("select action, result from admin.audit_log where request_id = $1 and phase = 'outcome'", [job?.request_id]);
      expect((await outcomes()).rows).toEqual([{ action: 'cms.version.publish', result: 'SUCCESS' }]);
      await ctx.owner.query('select admin.sweep_audit_outcomes()');
      expect((await outcomes()).rows).toHaveLength(1);
    });

    it('runs the maintenance gate and queue metrics as qm_admin_consumer, which cannot read admin.admins', async () => {
      await ctx.owner.query(
        "insert into admin.maintenance (maintenance_id, module, enabled) values ($1, 'admin', true) on conflict (module) do update set enabled = true",
        [ulid()],
      );
      expect((await adminMaintenance(ctx.consumerDb).get()).enabled).toBe(true);
      const gauges: number[] = [];
      const metrics = { gauge: (_n: string, _d: unknown, v: number) => void gauges.push(v) } as unknown as Metrics;
      const result = await reportAdminQueueMetrics({ db: ctx.consumerDb, metrics });
      expect(gauges).toEqual([result.deadLetterDepth]);
      await expect(ctx.consumerDb.run({ kind: 'system' }, (tx) => tx.query('select 1 from admin.admins'))).rejects.toMatchObject({ code: '42501' });
    });

    it('refuses a request without a valid consumer token', async () => {
      const bad = new Request('https://admin.qmath.invalid/api/internal/consumers/admin', { method: 'POST', headers: { authorization: 'Bearer v1.1.00' } });
      await expect(consumer([])(bad)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    });
  });
});
