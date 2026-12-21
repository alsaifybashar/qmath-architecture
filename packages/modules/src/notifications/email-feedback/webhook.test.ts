import { createHash, createHmac } from 'node:crypto';
import { MaintenanceChecker } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createResendWebhook, feedbackSchema, verifySvixSignature } from './index.js';

// Synthetic signing secret: whsec_ + base64 of a fixed test key. No hosted service is called.
const KEY = Buffer.from('synthetic-resend-webhook-key-for-tests');
const SECRET = `whsec_${KEY.toString('base64')}`;
const NOW = 1_766_000_000_000;
const TS = String(NOW / 1000);
const URL_ = 'https://app.qmath.invalid/api/notifications/v1/webhooks/resend';
const sign = (id: string, ts: string, body: string, key = KEY) =>
  `v1,${createHmac('sha256', key).update(`${id}.${ts}.${body}`).digest('base64')}`;
const bounced = JSON.stringify({ type: 'email.bounced', created_at: '2026-12-20T10:00:00Z', data: { email_id: 'e1', to: [' Student@Example.test '], bounce: { type: 'Permanent', subType: 'Suppressed' } } });
const HASH = createHash('sha256').update('student@example.test').digest('hex');

function post(body: string, headers: Record<string, string> = {}, id = 'msg_2abcDEF') {
  return new Request(URL_, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', 'svix-id': id, 'svix-timestamp': TS, 'svix-signature': sign(id, TS, body), ...headers },
  });
}

function setup(opts: { seen?: boolean; secret?: string } = {}) {
  let misconfigured = 0;
  const { db, calls } = fakeDb((text) => (text.includes('insert into notifications.resend_events') ? (opts.seen ? [] : [{}]) : []));
  const logs: unknown[] = [];
  const handle = createResendWebhook({
    db,
    maintenance: new MaintenanceChecker({ module: 'notifications', load: async () => ({ enabled: false, until: null }) }),
    secret: () => opts.secret ?? SECRET,
    now: () => NOW,
    log: (entry) => void logs.push(entry),
    misconfigured: () => void misconfigured++,
  });
  const sent = () => calls.filter((c) => c.text.includes('pgmq.send')).map((c) => [c.values[0], JSON.parse(String(c.values[1]))]);
  return { handle, calls, sent, logs, misconfigured: () => misconfigured };
}

describe('POST /api/notifications/v1/webhooks/resend', () => {
  it('verifies the signature, records the event ID and enqueues the address hash, never the address', async () => {
    const { handle, calls, sent, logs } = setup();
    expect((await handle(post(bounced))).status).toBe(200);
    expect(calls[0]?.values).toEqual(['msg_2abcDEF']);
    expect(sent()).toEqual([['notifications_feedback', { resendEventId: 'msg_2abcDEF', addressSha256: HASH, reason: 'bounce' }]]);
    expect(feedbackSchema.safeParse(sent()[0]?.[1]).success).toBe(true);
    expect(calls.every((c) => c.actor.kind === 'system')).toBe(true);
    expect(JSON.stringify([calls, logs]).toLowerCase()).not.toContain('student@example.test');
    expect(logs).toEqual([{ resendEventId: 'msg_2abcDEF', outcome: 'enqueued' }]);
  });

  it('maps a complaint', async () => {
    const { handle, sent } = setup();
    const body = JSON.stringify({ type: 'email.complained', data: { to: ['student@example.test'] } });
    await handle(post(body));
    expect(sent()[0]?.[1]).toMatchObject({ reason: 'complaint' });
  });

  it('answers 200 to a redelivery without a second message', async () => {
    const { handle, sent, logs } = setup({ seen: true });
    expect((await handle(post(bounced))).status).toBe(200);
    expect(sent()).toEqual([]);
    expect(logs).toEqual([{ resendEventId: 'msg_2abcDEF', outcome: 'duplicate' }]);
  });

  it('rejects a bad signature with 400 and touches nothing', async () => {
    for (const headers of [
      { 'svix-signature': sign('msg_2abcDEF', TS, bounced, Buffer.from('another-key')) },
      { 'svix-signature': sign('msg_2abcDEF', TS, `${bounced} `) },
      { 'svix-signature': 'v1,bm9wZQ==' },
      { 'svix-signature': '' },
      { 'svix-id': 'msg_other' },
    ]) {
      const { handle, calls } = setup();
      await expect(handle(post(bounced, headers))).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
      expect(calls).toEqual([]);
    }
  });

  it('rejects a stale or future timestamp', async () => {
    for (const ts of [String(NOW / 1000 - 301), String(NOW / 1000 + 301), 'abc']) {
      const { handle, calls } = setup();
      const headers = { 'svix-timestamp': ts, 'svix-signature': sign('msg_2abcDEF', ts, bounced) };
      await expect(handle(post(bounced, headers))).rejects.toMatchObject({ status: 400 });
      expect(calls).toEqual([]);
    }
  });

  it('refuses a body over the 16 KB limit', async () => {
    const big = JSON.stringify({ type: 'email.bounced', data: { to: ['a@example.test'] }, pad: 'x'.repeat(17 * 1024) });
    const { handle, calls } = setup();
    await expect(handle(post(big))).rejects.toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(calls).toEqual([]);
  });

  it('acknowledges and drops other event types, whatever their data', async () => {
    for (const event of [
      { type: 'email.delivered', data: { to: ['student@example.test'] } },
      { type: 'contact.created', data: { id: 'c1' } },
      { type: 'domain.updated' },
    ]) {
      const { handle, calls, logs } = setup();
      expect((await handle(post(JSON.stringify(event)))).status).toBe(200);
      expect(calls).toEqual([]);
      expect(logs).toEqual([{ resendEventId: 'msg_2abcDEF', outcome: 'ignored' }]);
    }
  });

  it('suppresses only a Permanent bounce; other bounce types are acknowledged and dropped', async () => {
    for (const bounce of [{ type: 'Temporary' }, { type: 'Transient' }, { type: 'Undetermined' }, undefined]) {
      const { handle, calls, logs } = setup();
      const body = JSON.stringify({ type: 'email.bounced', data: { to: ['student@example.test'], ...(bounce ? { bounce } : {}) } });
      expect((await handle(post(body))).status).toBe(200);
      expect(calls).toEqual([]);
      expect(logs).toEqual([{ resendEventId: 'msg_2abcDEF', outcome: 'ignored' }]);
    }
  });

  it('refuses a bounce or complaint without recipients', async () => {
    const { handle, calls } = setup();
    await expect(handle(post(JSON.stringify({ type: 'email.complained', data: {} })))).rejects.toMatchObject({ status: 400 });
    expect(calls).toEqual([]);
  });

  it('answers 503 and reports it when the signing secret is not configured, so the provider retries', async () => {
    const { handle, misconfigured } = setup({ secret: '' });
    await expect(handle(post(bounced))).rejects.toMatchObject({ status: 503 });
    expect(misconfigured()).toBe(1);
  });
});

describe('verifySvixSignature', () => {
  it('accepts any matching v1 signature in a rotated list', () => {
    const headers = { id: 'msg_1', timestamp: TS, signature: `v1,b2xk ${sign('msg_1', TS, '{}')}` };
    expect(verifySvixSignature(SECRET, headers, '{}', NOW / 1000)).toBe(true);
    expect(verifySvixSignature('not-whsec', headers, '{}', NOW / 1000)).toBe(false);
  });

  it('refuses everything when the secret decodes to an empty key', () => {
    for (const secret of ['whsec_', 'whsec_!!!!']) {
      const forged = { id: 'msg_1', timestamp: TS, signature: sign('msg_1', TS, '{}', Buffer.alloc(0)) };
      expect(verifySvixSignature(secret, forged, '{}', NOW / 1000)).toBe(false);
    }
  });
});
