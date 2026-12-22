import { describe, expect, it } from 'vitest';
import { createIdempotencyRunner } from '@qmath/server';
import { ADMIN_ID, NOW_SEC, OTHER_ID, adminClaims, buildApi, call, invoke, req } from './admin.test-helper.js';

const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/;

function guarded(options: Parameters<typeof buildApi>[0], spec: { groups: readonly ('admin-support' | 'auditor' | 'admin-finance')[]; stepUp?: boolean } = { groups: ['admin-support'] }) {
  const built = buildApi(options);
  let ran = 0;
  const handler = built.api.withAdmin({ ...spec, action: 'test.action', target: () => ({ type: 'user', id: OTHER_ID }) }, (ctx) => {
    ran += 1;
    ctx.audit.reason = 'because';
    return { status: 200, body: { ok: true } };
  });
  return { ...built, handler, ran: () => ran };
}

describe('withAdmin authorization matrix', () => {
  const cases: [string, Parameters<typeof buildApi>[0], number, string][] = [
    ['no token', { tokens: {} }, 401, 'UNAUTHENTICATED'],
    ['no qm:uid', { tokens: { good: adminClaims({ 'qm:uid': undefined }) }, roles: ['admin-support'] }, 401, 'UNAUTHENTICATED'],
    ['aal1', { tokens: { good: adminClaims({ aal: 'aal1' }) }, roles: ['admin-support'] }, 401, 'STEP_UP_REQUIRED'],
    ['no admins row', { roles: undefined }, 403, 'FORBIDDEN'],
    ['no admins row at aal1', { tokens: { good: adminClaims({ aal: 'aal1' }) }, roles: undefined }, 403, 'FORBIDDEN'],
    ['wrong role', { roles: ['auditor'] }, 403, 'FORBIDDEN'],
    ['roles only in the token', { tokens: { good: adminClaims({ roles: ['admin-support'], 'qm:roles': ['admin-support'] }) }, roles: undefined }, 403, 'FORBIDDEN'],
  ];
  for (const [name, options, status, code] of cases) {
    it(`${name}: ${status} ${code}, nothing audited, action not run`, async () => {
      const { handler, audits, ran } = guarded({ ...options });
      const result = await invoke(handler, req('/v1/x', { token: 'good' }));
      expect(result).toMatchObject({ status, code });
      expect(audits).toEqual([]);
      expect(ran()).toBe(0);
    });
  }

  it('treats a disabled admin (no active row) as having no role', async () => {
    const { handler, calls } = guarded({ roles: undefined });
    await expect(invoke(handler, req('/v1/x', { token: 'good' }))).resolves.toMatchObject({ status: 403 });
    expect(calls[0]?.text).toContain('disabled_at is null');
  });

  it('lets a matching role through and runs the lookup as the caller', async () => {
    const { handler, calls, ran } = guarded({ roles: ['admin-support'] });
    await expect(invoke(handler, req('/v1/x', { token: 'good' }))).resolves.toMatchObject({ status: 200, body: { ok: true } });
    expect(ran()).toBe(1);
    expect(calls[0]).toMatchObject({ actor: { kind: 'student', claims: { 'qm:uid': ADMIN_ID } }, values: [ADMIN_ID] });
  });

  it('lets admin-super satisfy any group', async () => {
    const { handler } = guarded({ roles: ['admin-super'] }, { groups: ['auditor'] });
    await expect(invoke(handler, req('/v1/x', { token: 'good' }))).resolves.toMatchObject({ status: 200 });
  });

  it('requires a TOTP verification within 10 minutes for step-up routes', async () => {
    const stale = adminClaims({ amr: [{ method: 'totp', timestamp: NOW_SEC - 601 }] });
    const stalePassword = adminClaims({ amr: [{ method: 'password', timestamp: NOW_SEC - 5 }] });
    const fresh = adminClaims({ amr: [{ method: 'totp', timestamp: NOW_SEC - 599 }] });
    const { handler } = guarded({ roles: ['admin-support'], tokens: { stale, stalePassword, fresh } }, { groups: ['admin-support'], stepUp: true });
    await expect(invoke(handler, req('/v1/x', { token: 'stale' }))).resolves.toMatchObject({ status: 401, code: 'STEP_UP_REQUIRED' });
    await expect(invoke(handler, req('/v1/x', { token: 'stalePassword' }))).resolves.toMatchObject({ status: 401, code: 'STEP_UP_REQUIRED' });
    await expect(invoke(handler, req('/v1/x', { token: 'fresh' }))).resolves.toMatchObject({ status: 200 });
  });

  it('falls back to the SSR session cookie token when there is no bearer token', async () => {
    const { handler } = guarded({ roles: ['admin-support'], sessionToken: 'good' });
    await expect(invoke(handler, req('/v1/x'))).resolves.toMatchObject({ status: 200 });
  });

  it('maps a failing admin lookup to 503 DEPENDENCY_UNAVAILABLE', async () => {
    const { handler, ran } = guarded({ lookupFails: true });
    await expect(invoke(handler, req('/v1/x', { token: 'good' }))).resolves.toMatchObject({ status: 503, code: 'DEPENDENCY_UNAVAILABLE' });
    expect(ran()).toBe(0);
  });

  const secret = 'password authentication failed for user "qm_admin_login"';
  const failures: [string, Error, string][] = [
    ['a SQLSTATE', Object.assign(new Error(secret), { code: '28P01' }), '28P01'],
    ['a code on the cause', new Error(secret, { cause: Object.assign(new Error(secret), { code: 'ECONNREFUSED' }) }), 'ECONNREFUSED'],
    ['the class name without a code', new TypeError(secret), 'TypeError'],
    ['the class name when the code is not a plain token', Object.assign(new Error(secret), { code: secret }), 'Error'],
  ];
  for (const [name, lookupFails, errorCode] of failures) {
    it(`logs ${name} for a failing admin lookup, never the message`, async () => {
      const { handler, logs } = guarded({ lookupFails });
      await expect(invoke(handler, req('/v1/x', { token: 'good' }))).resolves.toMatchObject({ status: 503 });
      expect(logs).toEqual([{ msg: 'admin lookup failed', errorCode, correlationId: 'corr-12345678' }]);
    });
  }
});

describe('withAdmin audit', () => {
  it('writes the intent row before the action and the outcome row after, with opaque IDs and a truncated IP', async () => {
    const { handler, audits } = guarded({ roles: ['admin-support'] });
    const request = req('/v1/x', { token: 'good', headers: { 'x-forwarded-for': '203.0.113.77, 10.0.0.1' } });
    await call(handler, request);
    expect(audits.map((a) => a.phase)).toEqual(['intent', 'outcome']);
    const [intent, outcome] = audits;
    expect(intent).toMatchObject({
      actorUserId: ADMIN_ID, actorRoles: ['admin-support'], ip: '203.0.113.0', aal: 'aal2', action: 'test.action',
      targetType: 'user', targetId: OTHER_ID, result: null, reason: null,
    });
    expect(outcome).toMatchObject({ result: 'SUCCESS', reason: 'because', requestId: intent?.requestId, action: 'test.action' });
    expect(audits.map((a) => a.correlationId)).toEqual(['corr-12345678', 'corr-12345678']);
    expect(intent?.requestId).not.toBe('corr-12345678');
    expect(intent?.auditId).not.toBe(outcome?.auditId);
    expect(JSON.stringify(audits)).not.toContain('203.0.113.77');
  });

  it('generates a fresh request ID per request', async () => {
    const { handler, audits } = guarded({ roles: ['admin-support'] });
    for (let i = 0; i < 2; i++) await call(handler, req('/v1/x', { token: 'good' }));
    expect(new Set(audits.map((a) => a.requestId)).size).toBe(2);
  });

  it('fails closed with 503 AUDIT_UNAVAILABLE when the intent insert fails, and does not run the action', async () => {
    const { handler, ran, audits, logs } = guarded({ roles: ['admin-support'], failAudit: (phase) => phase === 'intent' });
    await expect(invoke(handler, req('/v1/x', { token: 'good' }))).resolves.toMatchObject({ status: 503, code: 'AUDIT_UNAVAILABLE' });
    expect(ran()).toBe(0);
    expect(audits).toEqual([]);
    expect(logs).toEqual([expect.objectContaining({ msg: 'audit intent failed', errorCode: '42501' })]);
  });

  it('writes a FAILURE outcome and rethrows when the action throws', async () => {
    const built = buildApi({ roles: ['admin-support'] });
    const handler = built.api.withAdmin({ groups: ['admin-support'], action: 'test.fail' }, () => {
      throw new Error('boom');
    });
    await expect(call(handler, req('/v1/x', { token: 'good' }))).rejects.toThrow('boom');
    expect(built.audits.map((a) => [a.phase, a.result])).toEqual([['intent', null], ['outcome', 'FAILURE']]);
  });

  it('writes a FAILURE outcome for a problem response returned by the action', async () => {
    const built = buildApi({ roles: ['admin-support'] });
    const handler = built.api.withAdmin({ groups: ['admin-support'], action: 'test.fail' }, () => ({ status: 404, body: {} }));
    await call(handler, req('/v1/x', { token: 'good' }));
    expect(built.audits.at(-1)).toMatchObject({ phase: 'outcome', result: 'FAILURE' });
  });

  it('leaves the outcome of a 202 to the job completion handler', async () => {
    const built = buildApi({ roles: ['admin-support'] });
    const handler = built.api.withAdmin({ groups: ['admin-support'], action: 'test.long' }, () => ({ status: 202, body: { jobId: 'j' } }));
    await call(handler, req('/v1/x', { token: 'good' }));
    expect(built.audits.map((a) => a.phase)).toEqual(['intent']);
  });

  it('writes the outcome of a 202 at once when the handler marks the work settled', async () => {
    const built = buildApi({ roles: ['admin-support'] });
    const handler = built.api.withAdmin({ groups: ['admin-support'], action: 'test.accepted' }, (ctx) => {
      ctx.audit.settled = true;
      return { status: 202, body: { jobId: 'j' } };
    });
    await call(handler, req('/v1/x', { token: 'good' }));
    expect(built.audits.map((a) => [a.phase, a.result])).toEqual([['intent', null], ['outcome', 'SUCCESS']]);
  });

  it('still returns the result when only the outcome insert fails (the sweeper writes UNKNOWN)', async () => {
    const { handler, logs } = guarded({ roles: ['admin-support'], failAudit: (phase) => phase === 'outcome' });
    await expect(invoke(handler, req('/v1/x', { token: 'good' }))).resolves.toMatchObject({ status: 200 });
    expect(logs).toEqual([expect.objectContaining({ msg: 'audit outcome failed', errorCode: '42501' })]);
  });

  it('keeps every audit write under the admin token, never as system work', async () => {
    const { handler, calls } = guarded({ roles: ['admin-support'] });
    await call(handler, req('/v1/x', { token: 'good' }));
    expect(calls.every((c) => c.actor.kind === 'student')).toBe(true);
    expect(calls.filter((c) => c.text.includes('insert into admin.audit_log'))).toHaveLength(2);
  });

  it('generates ULID request IDs by default', async () => {
    const { createWithAdmin } = await import('./with-admin.js');
    const built = buildApi({ roles: ['admin-support'] });
    const withAdmin = createWithAdmin({ db: built.db, verifyToken: async () => adminClaims() });
    const handler = withAdmin({ groups: ['admin-support'], action: 'a.b' }, () => ({ status: 200 }));
    await call(handler, req('/v1/x', { token: 'good' }));
    expect(built.audits[0]?.requestId).toMatch(ULID_PATTERN);
    expect(built.audits[0]?.auditId).toMatch(ULID_PATTERN);
  });
});

describe('withAdmin idempotency', () => {
  it('scopes Idempotency-Key to the admin and requires the header', async () => {
    const seen: string[] = [];
    const store = new Map<string, unknown>();
    const idempotency = createIdempotencyRunner({
      store: {
        claim: async (key, record) => (seen.push(key), store.has(key) ? (store.get(key) as never) : (store.set(key, record), undefined)),
        complete: async () => undefined,
        release: async () => undefined,
      },
    });
    const { createWithAdmin } = await import('./with-admin.js');
    const built = buildApi({ roles: ['admin-finance'] });
    const withAdmin = createWithAdmin({ db: built.db, verifyToken: async () => adminClaims(), idempotency });
    const handler = withAdmin({ groups: ['admin-finance'], action: 'refund.issue' }, (ctx) =>
      ctx.idempotent('{}', async () => ({ status: 200, body: { done: true } })),
    );
    const withKey = req('/v1/x', { token: 'good', headers: { 'idempotency-key': '01JTESTKEY0000000000000000' } });
    await call(handler, withKey);
    expect(seen).toEqual([`${ADMIN_ID}#01JTESTKEY0000000000000000`]);
    const without = req('/v1/x', { token: 'good' });
    await expect(call(handler, without)).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    expect(built.audits.at(-1)).toMatchObject({ phase: 'outcome', result: 'FAILURE' });
  });
});
