import { describe, expect, it } from 'vitest';
import { decodeCursor, encodeCursor } from '@qmath/server';
import type { AdminComponents } from '@qmath/contracts/api';
import { MODULES } from '../../index.js';
import type { HealthPorts } from '../domain/ports/index.js';
import { HEALTH_CACHE_TTL_MS } from '../domain/health.js';
import { ADMIN_ID, NOW, NOW_SEC, OTHER_ID, adminClaims, allUnknownPorts, buildApi, call, invoke, req } from './admin.test-helper.js';

type Schemas = AdminComponents['schemas'];
const JOB_ID = '01JTESTJ0B0000000000000001';
const jobArgs = (jobId: string) => ({ params: Promise.resolve({ jobId }) });
const sorted = (o: object) => Object.keys(o).sort();

describe('GET /v1/me', () => {
  it('returns identity, groups from admins and the latest MFA factor, in the contract shape', async () => {
    const { api, audits } = buildApi({ roles: ['admin-support', 'cms-editor'] });
    const result = await invoke(api.me, req('/v1/me', { token: 'good' }));
    const body = result.body as Schemas['AdminIdentity'];
    expect(result.status).toBe(200);
    expect(sorted(body)).toEqual(['adminId', 'groups', 'mfaMethod']);
    expect(body).toEqual({ adminId: ADMIN_ID, groups: ['admin-support', 'cms-editor'], mfaMethod: 'totp' });
    expect(audits.map((a) => [a.phase, a.action, a.result])).toEqual([['intent', 'admin.me.view', null], ['outcome', 'admin.me.view', 'SUCCESS']]);
  });

  it('is open to every admin group, and never reads roles from the token', async () => {
    const tokens = { good: adminClaims({ 'qm:roles': ['admin-super'] }) };
    const { api } = buildApi({ roles: ['auditor'], tokens });
    const result = await invoke(api.me, req('/v1/me', { token: 'good' }));
    expect(result.body).toMatchObject({ groups: ['auditor'] });
  });

  it('refuses an admin whose only role is the retired grader (ADR-0047) with 403', async () => {
    const { api } = buildApi({ roles: ['grader'], tokens: { good: adminClaims() } });
    expect(await invoke(api.me, req('/v1/me', { token: 'good' }))).toMatchObject({ status: 403 });
  });

  it('reports webauthn when that was the latest factor', async () => {
    const tokens = { good: adminClaims({ amr: [{ method: 'totp', timestamp: NOW_SEC - 900 }, { method: 'webauthn', timestamp: NOW_SEC - 30 }] }) };
    const { api } = buildApi({ roles: ['auditor'], tokens });
    await expect(invoke(api.me, req('/v1/me', { token: 'good' }))).resolves.toMatchObject({ body: { mfaMethod: 'webauthn' } });
  });

  it('answers 401 STEP_UP_REQUIRED when an aal2 token carries no second factor', async () => {
    const tokens = { good: adminClaims({ amr: [{ method: 'password', timestamp: NOW_SEC }] }) };
    const { api } = buildApi({ roles: ['auditor'], tokens });
    await expect(invoke(api.me, req('/v1/me', { token: 'good' }))).resolves.toMatchObject({ status: 401, code: 'STEP_UP_REQUIRED' });
  });

  it('checks the admins row before aal2, so a student never reaches step-up', async () => {
    const tokens = { aal1: adminClaims({ aal: 'aal1' }), aal2: adminClaims() };
    const student = buildApi({ roles: undefined, tokens });
    const admin = buildApi({ roles: ['auditor'], tokens });
    await expect(invoke(student.api.me, req('/v1/me', { token: 'aal1' }))).resolves.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(invoke(student.api.me, req('/v1/me', { token: 'aal2' }))).resolves.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await expect(invoke(admin.api.me, req('/v1/me', { token: 'aal1' }))).resolves.toMatchObject({ status: 401, code: 'STEP_UP_REQUIRED' });
    await expect(invoke(admin.api.me, req('/v1/me', { token: 'aal2' }))).resolves.toMatchObject({ status: 200 });
    expect([...student.audits, ...admin.audits].map((a) => a.result)).toEqual([null, 'SUCCESS']);
  });

  it('rejects unknown query parameters', async () => {
    const { api } = buildApi({ roles: ['auditor'] });
    await expect(invoke(api.me, req('/v1/me?x=1', { token: 'good' }))).resolves.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
  });
});

describe('GET /v1/jobs/{jobId}', () => {
  const row = (over: Record<string, unknown> = {}) => ({
    job_id: JOB_ID, kind: 'export', status: 'PENDING', requested_by: ADMIN_ID, result: null, error_code: null, started_at: null, finished_at: null, ...over,
  });
  const jobRows = (r: unknown) => (text: string) => (text.includes('from admin.jobs') ? [r] : undefined);

  it('maps PENDING to QUEUED and omits unset fields', async () => {
    const { api, audits } = buildApi({ roles: ['admin-support'], rows: jobRows(row()) });
    const result = await invoke(api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID));
    expect(result.body).toEqual({ jobId: JOB_ID, kind: 'export', status: 'QUEUED' });
    expect(audits[0]).toMatchObject({ action: 'job.view', targetType: 'job', targetId: JOB_ID });
  });

  it('returns timestamps, result and error for a finished job', async () => {
    const finished = row({
      kind: 'replay', status: 'FAILED', started_at: new Date('2026-12-11T10:00:00Z'), finished_at: '2026-12-11T10:00:05Z',
      result: { replayed: 3 }, error_code: 'CONSUMER_FAILED',
    });
    const { api } = buildApi({ roles: ['admin-super'], rows: jobRows(finished) });
    const result = await invoke(api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID));
    const body = result.body as Schemas['Job'];
    expect(body).toEqual({
      jobId: JOB_ID, kind: 'replay', status: 'FAILED', startedAt: '2026-12-11T10:00:00.000Z', finishedAt: '2026-12-11T10:00:05.000Z',
      result: { replayed: 3 }, error: 'CONSUMER_FAILED',
    });
  });

  it.each([
    ['PENDING', 'QUEUED'],
    ['RUNNING', 'RUNNING'],
    ['SUCCEEDED', 'SUCCEEDED'],
    ['FAILED', 'FAILED'],
  ])('status %s is %s', async (stored, shown) => {
    const { api } = buildApi({ roles: ['admin-support'], rows: jobRows(row({ status: stored })) });
    await expect(invoke(api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID))).resolves.toMatchObject({ body: { status: shown } });
  });

  it('is 404 when there is no visible row (RLS hides other admins\' jobs)', async () => {
    const { api, audits } = buildApi({ roles: ['admin-support'] });
    await expect(invoke(api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID))).resolves.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(audits.at(-1)).toMatchObject({ phase: 'outcome', result: 'FAILURE' });
  });

  it('is 403 for a job of another group, and admin-super may read any', async () => {
    const publish = jobRows(row({ kind: 'publish' }));
    const support = buildApi({ roles: ['admin-support'], rows: publish });
    await expect(invoke(support.api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID))).resolves.toMatchObject({ status: 403, code: 'FORBIDDEN' });
    const reviewer = buildApi({ roles: ['cms-reviewer'], rows: publish });
    await expect(invoke(reviewer.api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID))).resolves.toMatchObject({ status: 200 });
    const root = buildApi({ roles: ['admin-super'], rows: publish });
    await expect(invoke(root.api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID))).resolves.toMatchObject({ status: 200 });
  });

  it('never shows a job whose kind is outside the contract', async () => {
    const { api } = buildApi({ roles: ['admin-super'], rows: jobRows(row({ kind: 'mystery' })) });
    await expect(invoke(api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID))).resolves.toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
  });

  it('rejects a malformed job ID before anything is audited or queried', async () => {
    const { api, audits, calls } = buildApi({ roles: ['admin-support'] });
    await expect(invoke(api.job, req('/v1/jobs/x', { token: 'good' }), jobArgs('x'.repeat(65)))).resolves.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(audits).toEqual([]);
    expect(calls.some((c) => c.text.includes('admin.jobs'))).toBe(false);
  });

  it('queries by the ID only, with the caller\'s token', async () => {
    const { api, calls } = buildApi({ roles: ['admin-support'], rows: jobRows(row()) });
    await invoke(api.job, req(`/v1/jobs/${JOB_ID}`, { token: 'good' }), jobArgs(JOB_ID));
    const query = calls.find((c) => c.text.includes('from admin.jobs'));
    expect(query).toMatchObject({ values: [JOB_ID], actor: { kind: 'student' } });
  });
});

describe('GET /v1/audit', () => {
  const dbRow = (seq: number, over: Record<string, unknown> = {}) => ({
    audit_id: `01JTESTAUD${String(seq).padStart(16, '0')}`, seq: String(seq), ts: new Date(NOW - seq * 1000), phase: 'intent',
    request_id: 'req-1', correlation_id: 'corr-12345678', actor_user_id: OTHER_ID, action: 'user.suspend', target_type: 'user', target_id: ADMIN_ID, result: null, ...over,
  });
  const auditRows = (rows: unknown[]) => (text: string) => (text.includes('from admin.audit_log') ? rows : undefined);

  it('is for auditors only', async () => {
    const { api } = buildApi({ roles: ['admin-support'] });
    await expect(invoke(api.audit, req('/v1/audit', { token: 'good' }))).resolves.toMatchObject({ status: 403 });
  });

  it('returns records in the contract shape and audits itself as audit.query', async () => {
    const rows = [dbRow(9), dbRow(8, { phase: 'outcome', result: 'SUCCESS', target_type: null, target_id: null })];
    const { api, audits } = buildApi({ roles: ['auditor'], rows: auditRows(rows) });
    const result = await invoke(api.audit, req('/v1/audit', { token: 'good' }));
    const page = result.body as Schemas['AuditPage'];
    expect(sorted(page)).toEqual(['items', 'nextCursor']);
    expect(page.nextCursor).toBeNull();
    expect(page.items[0]).toEqual({
      auditId: '01JTESTAUD0000000000000009', actor: OTHER_ID, target: `user:${ADMIN_ID}`, action: 'user.suspend', phase: 'intent',
      correlationId: 'corr-12345678', at: new Date(NOW - 9000).toISOString(),
    });
    expect(page.items[1]).toMatchObject({ phase: 'outcome', outcome: 'SUCCESS' });
    expect(page.items[1]).not.toHaveProperty('target');
    expect(audits.map((a) => [a.phase, a.action])).toEqual([['intent', 'audit.query'], ['outcome', 'audit.query']]);
  });

  it('paginates newest first with a seq cursor and limit + 1 lookahead', async () => {
    const rows = [dbRow(9), dbRow(8), dbRow(7)];
    const first = buildApi({ roles: ['auditor'], rows: auditRows(rows) });
    const result = await invoke(first.api.audit, req('/v1/audit?limit=2', { token: 'good' }));
    const page = result.body as Schemas['AuditPage'];
    expect(page.items).toHaveLength(2);
    expect(decodeCursor(page.nextCursor as string)).toEqual({ seq: 8 });
    const select = first.calls.find((c) => c.text.includes('order by seq desc'));
    expect(select?.values[7]).toBe(3);

    const next = buildApi({ roles: ['auditor'], rows: auditRows([dbRow(7)]) });
    await invoke(next.api.audit, req(`/v1/audit?cursor=${page.nextCursor}`, { token: 'good' }));
    expect(next.calls.find((c) => c.text.includes('order by seq desc'))?.values).toEqual([null, null, null, null, null, null, 8, 21]);
  });

  it('passes every filter to the query', async () => {
    const { api, calls } = buildApi({ roles: ['auditor'], rows: auditRows([]) });
    const url = `/v1/audit?actor=${OTHER_ID}&target=user:${ADMIN_ID}&action=user.suspend&from=2026-12-01T00:00:00Z&to=2026-12-02T00:00:00%2B01:00`;
    await invoke(api.audit, req(url, { token: 'good' }));
    expect(calls.find((c) => c.text.includes('order by seq desc'))?.values).toEqual([
      OTHER_ID, 'user', ADMIN_ID, 'user.suspend', '2026-12-01T00:00:00.000Z', '2026-12-01T23:00:00.000Z', null, 21,
    ]);
  });

  it.each([
    ['unknown parameter', '?foo=1'],
    ['empty actor', '?actor='],
    ['bad from', '?from=yesterday'],
    ['from after to', '?from=2026-12-02T00:00:00Z&to=2026-12-01T00:00:00Z'],
    ['limit too big', '?limit=51'],
    ['limit zero', '?limit=0'],
    ['garbage cursor', '?cursor=!!'],
    ['cursor without seq', `?cursor=${encodeCursor({ id: 'x' })}`],
    ['cursor with a negative seq', `?cursor=${encodeCursor({ seq: -1 })}`],
    ['repeated parameter', '?actor=a&actor=b'],
  ])('rejects %s with 400 VALIDATION_FAILED', async (_name, query) => {
    const { api } = buildApi({ roles: ['auditor'] });
    const result = await invoke(api.audit, req(`/v1/audit${query}`, { token: 'good' }));
    expect(result).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
  });
});

describe('GET /v1/health', () => {
  const ok = (): HealthPorts => ({
    uptimeChecks: { states: async () => ({ profile: 'OK', billing: 'ALARM' }) },
    errorRates: { rates: async () => ({ profile: { p95Ms: 120, errors5xx: 2 } }) },
    dlqDepths: { depths: async () => ({ profile: 0, content: 3 }) },
    outboxLag: { lagSec: async () => ({ profile: 10, exams: 901 }) },
    staleJobs: { counts: async () => ({ planner: 1 }) },
    breakers: { states: async () => ({ tutor: 'open', billing: 'half_open' }) },
    availability: { monthlySli: async () => 0.9993 },
  });

  it('is for admin-support (and admin-super), not other groups', async () => {
    const wrong = buildApi({ roles: ['auditor'] });
    await expect(invoke(wrong.api.health, req('/v1/health', { token: 'good' }))).resolves.toMatchObject({ status: 403 });
    const root = buildApi({ roles: ['admin-super'] });
    await expect(invoke(root.api.health, req('/v1/health', { token: 'good' }))).resolves.toMatchObject({ status: 200 });
  });

  it('degrades to INSUFFICIENT_DATA instead of failing when every source is unavailable', async () => {
    const { api } = buildApi({ roles: ['admin-support'] });
    const result = await invoke(api.health, req('/v1/health', { token: 'good' }));
    const body = result.body as Schemas['AdminHealth'];
    expect(result.status).toBe(200);
    expect(body.modules.map((m) => m.module)).toEqual([...MODULES]);
    expect(body.modules.every((m) => m.alarmState === 'INSUFFICIENT_DATA' && sorted(m).join() === 'alarmState,module')).toBe(true);
    expect(body).not.toHaveProperty('availabilitySli');
    expect(body.generatedAt).toBe(new Date(NOW).toISOString());
  });

  it('reports what the sources answer and alarms on the README §13 conditions', async () => {
    const { api } = buildApi({ roles: ['admin-support'], ports: ok() });
    const body = (await invoke(api.health, req('/v1/health', { token: 'good' }))).body as Schemas['AdminHealth'];
    const by = Object.fromEntries(body.modules.map((m) => [m.module, m]));
    expect(by['profile']).toEqual({ module: 'profile', alarmState: 'OK', p95Ms: 120, errors5xx: 2, dlqDepth: 0 });
    expect(by['billing']).toMatchObject({ alarmState: 'ALARM', breakerState: 'half_open' });
    expect(by['content']).toMatchObject({ alarmState: 'ALARM', dlqDepth: 3 });
    expect(by['exams']?.alarmState).toBe('ALARM');
    expect(by['planner']?.alarmState).toBe('ALARM');
    expect(by['tutor']).toMatchObject({ alarmState: 'ALARM', breakerState: 'open' });
    expect(by['gamification']?.alarmState).toBe('INSUFFICIENT_DATA');
    expect(body.availabilitySli).toBe(0.9993);
  });

  it('keeps one failing source from hiding the others', async () => {
    const ports = { ...ok(), uptimeChecks: allUnknownPorts().uptimeChecks };
    const { api } = buildApi({ roles: ['admin-support'], ports });
    const body = (await invoke(api.health, req('/v1/health', { token: 'good' }))).body as Schemas['AdminHealth'];
    expect(body.modules.find((m) => m.module === 'profile')).toMatchObject({ alarmState: 'OK', p95Ms: 120 });
  });

  it('serves the cached view for 5 minutes', async () => {
    let reads = 0;
    let clock = NOW;
    const ports = { ...allUnknownPorts(), dlqDepths: { depths: async () => ((reads += 1), {}) } };
    const { createAdminApi } = await import('./index.js');
    const built = buildApi({ roles: ['admin-support'] });
    const api = createAdminApi({ db: built.db, verifyToken: async () => adminClaims(), healthPorts: ports, aiSpend: { monthToDate: async () => ({ spent: 0, cap: 0 }) }, now: () => clock, log: () => undefined });
    const get = () => call(api.health, req('/v1/health', { token: 'good' }));
    await get();
    clock += HEALTH_CACHE_TTL_MS - 1;
    await get();
    expect(reads).toBe(1);
    clock += 1;
    await get();
    expect(reads).toBe(2);
  });
});
