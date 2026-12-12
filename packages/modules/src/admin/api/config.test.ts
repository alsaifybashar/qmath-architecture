import { describe, expect, it } from 'vitest';
import { problems } from '@qmath/server';
import type { AdminComponents } from '@qmath/contracts/api';
import { MODULES } from '../../index.js';
import { ADMIN_ID, NOW, NOW_SEC, adminClaims, invoke, req } from './admin.test-helper.js';
import { ADMIN_ORIGIN, buildConfigApi, flagRow, maintRow, put } from './config.test-helper.js';

type Schemas = AdminComponents['schemas'];
const flagArgs = (flagKey: string) => ({ params: Promise.resolve({ flagKey }) });
const moduleArgs = (module: string) => ({ params: Promise.resolve({ module }) });
const sorted = (o: object) => Object.keys(o).sort();
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

describe('GET /v1/flags', () => {
  it('lists flags in the contract shape, audited', async () => {
    const { api, audits } = buildConfigApi({ flags: [flagRow({ key: 'b-flag', enabled: true }), flagRow({ key: 'a-flag' })] });
    const result = await invoke(api.listFlags, req('/v1/flags', { token: 'good' }));
    const body = result.body as Schemas['FlagList'];
    expect(result.status).toBe(200);
    expect(sorted(body)).toEqual(['items']);
    expect(body.items).toEqual([
      { flagKey: 'a-flag', enabled: false, updatedAt: '2026-12-01T10:00:00.000Z' },
      { flagKey: 'b-flag', enabled: true, updatedAt: '2026-12-01T10:00:00.000Z' },
    ]);
    expect(audits.map((a) => [a.phase, a.action, a.result])).toEqual([['intent', 'flag.list', null], ['outcome', 'flag.list', 'SUCCESS']]);
  });

  it('is admin-super only', async () => {
    const { api } = buildConfigApi({ roles: ['admin-support'] });
    await expect(invoke(api.listFlags, req('/v1/flags', { token: 'good' }))).resolves.toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('rejects query parameters', async () => {
    const { api } = buildConfigApi();
    await expect(invoke(api.listFlags, req('/v1/flags?x=1', { token: 'good' }))).resolves.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
  });
});

describe('PUT /v1/flags/{flagKey}', () => {
  const putFlag = (api: ReturnType<typeof buildConfigApi>['api'], body: unknown, key = 'new-dashboard', init: Parameters<typeof put>[2] = { token: 'good' }) =>
    invoke(api.putFlag, put(`/v1/flags/${key}`, body, init), flagArgs(key));

  it('updates the flag with a version check and emits config.deployed in the same transaction', async () => {
    const { api, state, audits } = buildConfigApi({ flags: [flagRow()], maintenance: [maintRow({ module: 'billing' })] });
    const result = await putFlag(api, { enabled: true });
    expect(result).toMatchObject({ status: 200, body: { flagKey: 'new-dashboard', enabled: true, updatedAt: new Date(NOW).toISOString() } });
    expect(sorted(result.body as object)).toEqual(['enabled', 'flagKey', 'updatedAt']);
    expect(state.flags[0]).toMatchObject({ enabled: true, version: 4 });

    expect(state.outbox).toHaveLength(1);
    const [event] = state.outbox;
    expect(event).toMatchObject({ source: 'qmath.admin', detailType: 'config.deployed' });
    expect(event?.envelope.data).toEqual({ profile: 'feature-flags', version: '6', modulesInMaintenance: ['billing'] });
    expect(event?.envelope.meta).toMatchObject({ correlationId: 'corr-12345678', producer: 'admin', occurredAt: '2026-12-12T09:00:00Z' });

    expect(audits.map((a) => [a.phase, a.action, a.targetType, a.targetId, a.result])).toEqual([
      ['intent', 'flag.set', 'flag', 'new-dashboard', null],
      ['outcome', 'flag.set', 'flag', 'new-dashboard', 'SUCCESS'],
    ]);
    expect(audits[1]).toMatchObject({ diff: { enabled: { from: false, to: true }, version: 4 } });
  });

  it('carries only the profile, a version and module names in the event', async () => {
    const { api, state } = buildConfigApi({ flags: [flagRow({ key: 'secret-flag-name' })], maintenance: [maintRow({ message_en: 'Back soon, call Ada' })] });
    await putFlag(api, { enabled: true }, 'secret-flag-name');
    const json = JSON.stringify(state.outbox[0]?.envelope);
    expect(json).not.toContain('secret-flag-name');
    expect(json).not.toContain('Back soon');
    expect(json).not.toContain(ADMIN_ID);
    expect(Object.keys(state.outbox[0]?.envelope.data ?? {}).sort()).toEqual(['modulesInMaintenance', 'profile', 'version']);
    expect(state.outbox[0]?.eventId).toMatch(ULID);
  });

  it('requires admin-super and a TOTP verification in the last 10 minutes, and writes nothing otherwise', async () => {
    const stale = adminClaims({ amr: [{ method: 'totp', timestamp: NOW_SEC - 700 }] });
    const stepUp = buildConfigApi({ flags: [flagRow()], tokens: { good: stale } });
    await expect(putFlag(stepUp.api, { enabled: true })).resolves.toMatchObject({ status: 401, code: 'STEP_UP_REQUIRED' });
    const support = buildConfigApi({ flags: [flagRow()], roles: ['admin-support'] });
    await expect(putFlag(support.api, { enabled: true })).resolves.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    for (const built of [stepUp, support]) {
      expect(built.state.outbox).toEqual([]);
      expect(built.state.flags[0]).toMatchObject({ enabled: false, version: 3 });
      expect(built.audits).toEqual([]);
    }
  });

  const invalid: [string, unknown, string?][] = [
    ['an empty body', ''],
    ['invalid JSON', '{'],
    ['a missing enabled', {}],
    ['a non-boolean enabled', { enabled: 'yes' }],
    ['an unknown field', { enabled: true, value: 1 }],
    ['an array body', [true]],
    ['an uppercase flag key', { enabled: true }, 'Bad_Key'],
    ['a flag key over 64 characters', { enabled: true }, 'a'.repeat(65)],
    ['a body over 16 KB', { enabled: true, pad: 'x'.repeat(17 * 1024) }],
  ];
  for (const [name, body, key] of invalid) {
    it(`rejects ${name} with 400 and changes nothing`, async () => {
      const { api, state } = buildConfigApi({ flags: [flagRow()] });
      await expect(putFlag(api, body, key)).resolves.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      expect(state.outbox).toEqual([]);
      expect(state.flags[0]).toMatchObject({ enabled: false, version: 3 });
    });
  }

  it('answers 404 for an unknown flag and emits nothing; the outcome is FAILURE', async () => {
    const { api, state, audits } = buildConfigApi({ flags: [flagRow()] });
    await expect(putFlag(api, { enabled: true }, 'no-such-flag')).resolves.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(state.outbox).toEqual([]);
    expect(audits.map((a) => a.result)).toEqual([null, 'FAILURE']);
  });

  it('answers 409 CONFLICT when the flag changed since it was read, and emits nothing', async () => {
    const { api, state } = buildConfigApi({
      flags: [flagRow()],
      beforeWrite: (s) => {
        if (s.flags[0]?.version === 3) s.flags[0].version = 4;
      },
    });
    await expect(putFlag(api, { enabled: true })).resolves.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(state.outbox).toEqual([]);
    expect(state.flags[0]).toMatchObject({ enabled: false });
  });

  it('rolls the flag change back when the outbox row cannot be written', async () => {
    const { api, state } = buildConfigApi({ flags: [flagRow()], failOutbox: true });
    await expect(putFlag(api, { enabled: true })).rejects.toThrow('outbox insert failed');
    expect(state.flags[0]).toMatchObject({ enabled: false, version: 3 });
    expect(state.outbox).toEqual([]);
  });

  it('replays an Idempotency-Key without a second change or event, and refuses a reused key with another body', async () => {
    const { api, state } = buildConfigApi({ flags: [flagRow()] });
    const headers = { 'idempotency-key': '01JTESTKEY0000000000000001' };
    const first = await putFlag(api, { enabled: true }, 'new-dashboard', { token: 'good', headers });
    const replay = await putFlag(api, { enabled: true }, 'new-dashboard', { token: 'good', headers });
    expect(replay).toEqual(first);
    expect(state.flags[0]?.version).toBe(4);
    expect(state.outbox).toHaveLength(1);
    await expect(putFlag(api, { enabled: false }, 'new-dashboard', { token: 'good', headers })).resolves.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
  });

  it('does not replay a stored response for another flag under the same key and body', async () => {
    const { api, state } = buildConfigApi({ flags: [flagRow(), flagRow({ flag_id: '01JTESTF1AG0000000000000BB', key: 'other' })] });
    const headers = { 'idempotency-key': '01JTESTKEY0000000000000001' };
    await putFlag(api, { enabled: true }, 'new-dashboard', { token: 'good', headers });
    await expect(putFlag(api, { enabled: true }, 'other', { token: 'good', headers })).resolves.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
    expect(state.outbox).toHaveLength(1);
  });

  it('rejects a malformed Idempotency-Key', async () => {
    const { api } = buildConfigApi({ flags: [flagRow()] });
    await expect(putFlag(api, { enabled: true }, 'new-dashboard', { token: 'good', headers: { 'idempotency-key': 'nope!' } })).resolves.toMatchObject({ status: 400 });
  });

  describe('CSRF on cookie-authenticated requests', () => {
    const cookie = (headers: Record<string, string>) => ({ headers });
    const cases: [string, Record<string, string>, number][] = [
      ['a missing Origin', {}, 403],
      ['a foreign Origin', { origin: 'https://evil.example' }, 403],
      ['Origin null', { origin: 'null' }, 403],
      ['a look-alike Origin', { origin: `${ADMIN_ORIGIN}.evil.example` }, 403],
      ['the admin Origin', { origin: ADMIN_ORIGIN }, 200],
    ];
    for (const [name, headers, status] of cases) {
      it(`${name} gives ${status}`, async () => {
        const { api, state } = buildConfigApi({ flags: [flagRow()], tokens: { cookie: adminClaims() }, sessionToken: 'cookie' });
        const result = await putFlag(api, { enabled: true }, 'new-dashboard', cookie(headers));
        expect(result.status).toBe(status);
        if (status === 403) {
          expect(result).toMatchObject({ code: 'FORBIDDEN' });
          expect(state.outbox).toEqual([]);
        }
      });
    }

    it('exempts Bearer requests, which carry no ambient credential', async () => {
      const { api } = buildConfigApi({ flags: [flagRow()] });
      await expect(putFlag(api, { enabled: true })).resolves.toMatchObject({ status: 200 });
    });

    it('refuses every cookie write when no origin is configured', async () => {
      const { api } = buildConfigApi({ flags: [flagRow()], tokens: { cookie: adminClaims() }, sessionToken: 'cookie', allowedOrigins: [] });
      await expect(putFlag(api, { enabled: true }, 'new-dashboard', cookie({ origin: ADMIN_ORIGIN }))).resolves.toMatchObject({ status: 403 });
    });

    it('answers 401 for a missing session before it looks at Origin', async () => {
      const { api } = buildConfigApi({ flags: [flagRow()] });
      await expect(putFlag(api, { enabled: true }, 'new-dashboard', {})).resolves.toMatchObject({ status: 401 });
    });
  });
});

describe('GET /v1/maintenance', () => {
  it('lists all 11 modules in order, defaulting to not in maintenance', async () => {
    const { api } = buildConfigApi({
      roles: ['admin-support'],
      maintenance: [maintRow({ module: 'billing', until: new Date('2026-12-12T06:00:00Z'), message_en: 'Back soon', message_sv: 'Snart tillbaka' })],
    });
    const result = await invoke(api.listMaintenance, req('/v1/maintenance', { token: 'good' }));
    const body = result.body as Schemas['MaintenanceList'];
    expect(result.status).toBe(200);
    expect(body.items.map((i) => i.module)).toEqual([...MODULES]);
    expect(body.items.find((i) => i.module === 'billing')).toEqual({
      module: 'billing', enabled: true, until: '2026-12-12T06:00:00.000Z', message_en: 'Back soon', message_sv: 'Snart tillbaka',
    });
    expect(body.items.find((i) => i.module === 'exams')).toEqual({ module: 'exams', enabled: false });
  });

  it('is open to admin-support but not to other groups', async () => {
    const finance = buildConfigApi({ roles: ['admin-finance'] });
    await expect(invoke(finance.api.listMaintenance, req('/v1/maintenance', { token: 'good' }))).resolves.toMatchObject({ status: 403 });
  });
});

describe('PUT /v1/maintenance/{module}', () => {
  const putMaintenance = (api: ReturnType<typeof buildConfigApi>['api'], module: string, body: unknown, init: Parameters<typeof put>[2] = { token: 'good' }) =>
    invoke(api.putMaintenance, put(`/v1/maintenance/${module}`, body, init), moduleArgs(module));

  it('creates the row, emits config.deployed with the full set and the version, and audits a config-only diff', async () => {
    const { api, state, audits } = buildConfigApi({ maintenance: [maintRow({ module: 'billing' })] });
    const result = await putMaintenance(api, 'exams', {
      enabled: true, until: '2026-12-12T08:00:00+02:00', message_en: 'Upgrade in progress', message_sv: 'Uppgradering pågår',
    });
    expect(result).toMatchObject({
      status: 200,
      body: { module: 'exams', enabled: true, until: '2026-12-12T06:00:00.000Z', message_en: 'Upgrade in progress', message_sv: 'Uppgradering pågår' },
    });
    expect(state.maintenance.find((m) => m.module === 'exams')).toMatchObject({ enabled: true, version: 1 });
    expect(state.outbox).toHaveLength(1);
    expect(state.outbox[0]).toMatchObject({ source: 'qmath.admin', detailType: 'config.deployed' });
    expect(state.outbox[0]?.envelope.data).toEqual({ profile: 'maintenance', version: '3', modulesInMaintenance: ['exams', 'billing'] });
    expect(JSON.stringify(state.outbox[0]?.envelope)).not.toContain('Upgrade in progress');

    expect(audits.map((a) => [a.phase, a.action, a.targetType, a.targetId])).toEqual([
      ['intent', 'maintenance.set', 'module', 'exams'],
      ['outcome', 'maintenance.set', 'module', 'exams'],
    ]);
    const diff = (audits[1] as unknown as { diff: Record<string, unknown> }).diff;
    expect(diff).toEqual({
      enabled: { from: false, to: true },
      until: { from: null, to: '2026-12-12T06:00:00.000Z' },
      messageChanged: true,
      version: 1,
    });
    expect(JSON.stringify(diff)).not.toContain('Upgrade');
  });

  it('bumps the version on update, drops the module from the set when disabled, and clears omitted fields', async () => {
    const { api, state } = buildConfigApi({
      maintenance: [maintRow({ module: 'billing', message_en: 'old' }), maintRow({ module: 'exams', version: 5 })],
    });
    const result = await putMaintenance(api, 'billing', { enabled: false });
    expect(result.body).toEqual({ module: 'billing', enabled: false });
    expect(state.maintenance.find((m) => m.module === 'billing')).toMatchObject({ version: 3, message_en: null, until: null });
    expect(state.outbox[0]?.envelope.data).toEqual({ profile: 'maintenance', version: '8', modulesInMaintenance: ['exams'] });
  });

  it('requires admin-super with step-up', async () => {
    const support = buildConfigApi({ roles: ['admin-support'] });
    await expect(putMaintenance(support.api, 'exams', { enabled: true })).resolves.toMatchObject({ status: 403 });
    const stale = buildConfigApi({ tokens: { good: adminClaims({ amr: [{ method: 'totp', timestamp: NOW_SEC - 700 }] }) } });
    await expect(putMaintenance(stale.api, 'exams', { enabled: true })).resolves.toMatchObject({ status: 401, code: 'STEP_UP_REQUIRED' });
    expect(support.state.outbox).toEqual([]);
    expect(stale.state.maintenance).toEqual([]);
  });

  it('accepts each of the 11 modules and rejects any other', async () => {
    for (const module of MODULES) {
      const { api, state } = buildConfigApi();
      await expect(putMaintenance(api, module, { enabled: true })).resolves.toMatchObject({ status: 200, body: { module } });
      expect(state.outbox[0]?.envelope.data).toMatchObject({ modulesInMaintenance: [module] });
    }
    const { api, state, audits } = buildConfigApi();
    await expect(putMaintenance(api, 'payments', { enabled: true })).resolves.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(state.outbox).toEqual([]);
    expect(audits).toEqual([]);
  });

  const invalid: [string, unknown][] = [
    ['an empty body', ''],
    ['a missing enabled', { until: '2026-12-12T08:00:00Z' }],
    ['a non-boolean enabled', { enabled: 1 }],
    ['an unknown field', { enabled: true, reason: 'x' }],
    ['a null until', { enabled: true, until: null }],
    ['a date-only until', { enabled: true, until: '2026-12-12' }],
    ['an impossible until', { enabled: true, until: '2026-13-45T99:00:00Z' }],
    ['a message over 500 characters', { enabled: true, message_en: 'x'.repeat(501) }],
    ['a non-string message', { enabled: true, message_sv: 7 }],
  ];
  for (const [name, body] of invalid) {
    it(`rejects ${name} with 400 and changes nothing`, async () => {
      const { api, state } = buildConfigApi();
      await expect(putMaintenance(api, 'exams', body)).resolves.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      expect(state.maintenance).toEqual([]);
      expect(state.outbox).toEqual([]);
    });
  }

  it('answers 409 when the row changed since it was read', async () => {
    const { api, state } = buildConfigApi({
      maintenance: [maintRow({ module: 'exams', enabled: false })],
      beforeWrite: (s) => {
        if (s.maintenance[0]?.version === 2) s.maintenance[0].version = 3;
      },
    });
    await expect(putMaintenance(api, 'exams', { enabled: true })).resolves.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(state.outbox).toEqual([]);
    expect(state.maintenance[0]).toMatchObject({ enabled: false });
  });

  it('answers 409 when another admin created the row first', async () => {
    const { api, state } = buildConfigApi({
      beforeWrite: (s) => {
        if (s.maintenance.length === 0) s.maintenance.push(maintRow({ module: 'exams', enabled: false, version: 1 }));
      },
    });
    await expect(putMaintenance(api, 'exams', { enabled: true })).resolves.toMatchObject({ status: 409, code: 'CONFLICT' });
    expect(state.outbox).toEqual([]);
  });

  it('rolls the maintenance change back when the outbox row cannot be written', async () => {
    const { api, state } = buildConfigApi({ maintenance: [maintRow({ module: 'exams', enabled: false })], failOutbox: true });
    await expect(putMaintenance(api, 'exams', { enabled: true })).rejects.toThrow('outbox insert failed');
    expect(state.maintenance[0]).toMatchObject({ enabled: false, version: 2 });
    expect(state.outbox).toEqual([]);
  });

  it('refuses a cookie-authenticated write from another origin', async () => {
    const { api, state } = buildConfigApi({ tokens: { cookie: adminClaims() }, sessionToken: 'cookie' });
    const request = put('/v1/maintenance/exams', { enabled: true }, { headers: { origin: 'https://evil.example' } });
    await expect(invoke(api.putMaintenance, request, moduleArgs('exams'))).resolves.toMatchObject({ status: 403 });
    expect(state.outbox).toEqual([]);
  });

  it('does not replay across modules under one Idempotency-Key', async () => {
    const { api } = buildConfigApi();
    const headers = { 'idempotency-key': '01JTESTKEY00000000000000AA' };
    await putMaintenance(api, 'exams', { enabled: true }, { token: 'good', headers });
    await expect(putMaintenance(api, 'billing', { enabled: true }, { token: 'good', headers })).resolves.toMatchObject({ status: 409, code: 'IDEMPOTENCY_KEY_REUSED' });
  });
});

describe('config.deployed ordering', () => {
  const lockIndex = (queries: { text: string }[]) => queries.findIndex((q) => q.text.includes('pg_advisory_xact_lock'));
  const indexOf = (queries: { text: string }[], part: string) => queries.findIndex((q) => q.text.includes(part));

  it('takes the config lock before reading or writing, on flag changes', async () => {
    const { api, queries } = buildConfigApi({ flags: [flagRow()] });
    await invoke(api.putFlag, put('/v1/flags/new-dashboard', { enabled: true }, { token: 'good' }), flagArgs('new-dashboard'));
    expect(queries[lockIndex(queries)]?.text).toContain("hashtext('admin.config')");
    expect(lockIndex(queries)).toBeGreaterThanOrEqual(0);
    for (const part of ['from admin.flags where key', 'update admin.flags', 'select module from admin.maintenance where enabled']) {
      expect(lockIndex(queries)).toBeLessThan(indexOf(queries, part));
    }
  });

  it('takes the config lock before reading or writing, on maintenance changes', async () => {
    const { api, queries } = buildConfigApi();
    await invoke(api.putMaintenance, put('/v1/maintenance/exams', { enabled: true }, { token: 'good' }), moduleArgs('exams'));
    expect(lockIndex(queries)).toBeGreaterThanOrEqual(0);
    for (const part of ['from admin.maintenance where module', 'insert into admin.maintenance', 'select module from admin.maintenance where enabled']) {
      expect(lockIndex(queries)).toBeLessThan(indexOf(queries, part));
    }
  });

  it('gives a first write on a fresh module a higher version than the previous event, even when another module is at version 5', async () => {
    const { api, state } = buildConfigApi({ maintenance: [maintRow({ module: 'billing', version: 5 })] });
    await invoke(api.putMaintenance, put('/v1/maintenance/billing', { enabled: true }, { token: 'good' }), moduleArgs('billing'));
    await invoke(api.putMaintenance, put('/v1/maintenance/exams', { enabled: true }, { token: 'good' }), moduleArgs('exams'));
    const versions = state.outbox.map((e) => Number(e.envelope.data['version']));
    expect(versions).toEqual([6, 7]);
    expect(state.outbox[1]?.envelope.data['modulesInMaintenance']).toEqual(['exams', 'billing']);
  });

  it('raises the version across a flag change followed by a maintenance change', async () => {
    const { api, state } = buildConfigApi({ flags: [flagRow()], maintenance: [maintRow({ module: 'billing', version: 2 })] });
    await invoke(api.putFlag, put('/v1/flags/new-dashboard', { enabled: true }, { token: 'good' }), flagArgs('new-dashboard'));
    await invoke(api.putMaintenance, put('/v1/maintenance/exams', { enabled: true }, { token: 'good' }), moduleArgs('exams'));
    await invoke(api.putFlag, put('/v1/flags/new-dashboard', { enabled: false }, { token: 'good' }), flagArgs('new-dashboard'));
    const versions = state.outbox.map((e) => Number(e.envelope.data['version']));
    expect(versions).toEqual([6, 7, 8]);
    expect(state.outbox.map((e) => e.envelope.data['profile'])).toEqual(['feature-flags', 'maintenance', 'feature-flags']);
  });
});

describe('GET /v1/costs', () => {
  const snapshot = new Date('2026-12-11T03:00:00Z');
  const costs = [
    { source: 'vercel', scope: 'total', amount: 20.5, snapshot_at: snapshot },
    { source: 'supabase', scope: 'total', amount: 25, snapshot_at: snapshot },
    { source: 'bedrock', scope: 'total', amount: 12.34567, snapshot_at: new Date('2026-12-11T04:00:00Z') },
    { source: 'bedrock', scope: 'tutor', amount: 12.34567, snapshot_at: snapshot },
    { source: 'vercel', scope: 'not-a-module', amount: 99, snapshot_at: snapshot },
  ];

  it('returns the month-to-date totals by service and module plus AI spend against the cap', async () => {
    const { api, queries, audits } = buildConfigApi({ costs });
    const result = await invoke(api.costs, req('/v1/costs', { token: 'good' }));
    const body = result.body as Schemas['Costs'];
    expect(result.status).toBe(200);
    expect(sorted(body)).toEqual(['aiSpend', 'byAccount', 'byModule', 'byService', 'snapshotAt']);
    expect(body.byService).toEqual([{ key: 'supabase', amount: 25 }, { key: 'vercel', amount: 20.5 }, { key: 'bedrock', amount: 12.3457 }]);
    expect(body.byModule).toEqual([{ key: 'tutor', amount: 12.3457 }]);
    expect(body.byAccount).toEqual([]);
    expect(body.aiSpend).toEqual({ spent: 12.5, cap: 100 });
    expect(body.snapshotAt).toBe('2026-12-11T04:00:00.000Z');
    expect(queries.find((q) => q.text.includes('admin.cost_snapshots'))?.values).toEqual([new Date(NOW).toISOString()]);
    expect(audits.map((a) => [a.action, a.result])).toEqual([['costs.view', null], ['costs.view', 'SUCCESS']]);
  });

  it('works with no snapshots yet', async () => {
    const { api } = buildConfigApi();
    const result = await invoke(api.costs, req('/v1/costs', { token: 'good' }));
    expect(result.body).toEqual({ byService: [], byModule: [], byAccount: [], aiSpend: { spent: 12.5, cap: 100 } });
  });

  it('is admin-super only', async () => {
    const { api } = buildConfigApi({ roles: ['admin-finance'], costs });
    await expect(invoke(api.costs, req('/v1/costs', { token: 'good' }))).resolves.toMatchObject({ status: 403 });
  });

  it('answers 503 DEPENDENCY_UNAVAILABLE while the tutor port is not implemented', async () => {
    const aiSpend = {
      monthToDate: async () => {
        throw problems.dependencyUnavailable();
      },
    };
    const { api, audits } = buildConfigApi({ costs, aiSpend });
    await expect(invoke(api.costs, req('/v1/costs', { token: 'good' }))).resolves.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    expect(audits.map((a) => a.result)).toEqual([null, 'FAILURE']);
  });

  it('answers 503 when the port returns an invalid amount', async () => {
    for (const bad of [{ spent: -1, cap: 10 }, { spent: Number.NaN, cap: 10 }, { spent: 1, cap: Number.POSITIVE_INFINITY }]) {
      const { api } = buildConfigApi({ aiSpend: { monthToDate: async () => bad } });
      await expect(invoke(api.costs, req('/v1/costs', { token: 'good' }))).resolves.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    }
  });

  it('rejects query parameters', async () => {
    const { api } = buildConfigApi();
    await expect(invoke(api.costs, req('/v1/costs?month=2026-11', { token: 'good' }))).resolves.toMatchObject({ status: 400 });
  });
});
