import { describe, expect, it } from 'vitest';
import { eventFixtures } from '@qmath/contracts/events';
import { fakeDb } from '../../fake-db.test-helper.js';
import { addressHash, sendEmailBatch } from './email.js';
import type { EmailSenderDeps } from './email.js';
import { EmailUnavailableError, resendSender } from './resend.js';
import type { OutgoingEmail } from './resend.js';
import { verifyUnsubscribeToken } from './unsubscribe.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';
const job = (over: object = {}) => ({
  key: 'evt-1',
  userId: USER,
  kind: 'billing',
  detailType: 'payment.failed',
  occurredAt: '2026-12-12T10:00:00Z',
  data: eventFixtures['payment.failed'].data,
  ...over,
});

interface State {
  messages?: unknown[];
  tombstoned?: boolean;
  pref?: boolean | undefined;
  suppressed?: boolean;
  stale?: boolean;
}

function setup(state: State = {}, over: Partial<EmailSenderDeps> = {}) {
  const messages = state.messages ?? [job()];
  const { db, calls } = fakeDb((text) => {
    if (text.includes('erasure_events')) return state.stale ? [{}] : [];
    if (text.includes('read_events')) return messages.map((message, i) => ({ msg_id: i + 1, message }));
    if (text.includes('tombstones')) return state.tombstoned ? [{}] : [];
    if (text.includes('notifications.preferences')) return state.pref === undefined ? [] : [{ allowed: state.pref }];
    if (text.includes('suppressions')) return state.suppressed ? [{}] : [];
    return [{}];
  });
  const sent: OutgoingEmail[] = [];
  const deps: EmailSenderDeps = {
    db,
    send: async (email) => void sent.push(email),
    recipient: async () => ({ email: 'Student@Example.test', locale: 'sv' }),
    opsAddress: 'ops@example.test',
    appBaseUrl: 'https://app.example.test/',
    unsubscribeSecret: () => ({ current: 'unsub-secret' }),
    ...over,
  };
  const deleted = () => calls.filter((c) => c.text.includes('pgmq.delete')).map((c) => c.values[1]);
  return { deps, sent, calls, deleted };
}

describe('sendEmailBatch', () => {
  it('sends in the student locale with the job key as idempotency key, then deletes the job', async () => {
    const { deps, sent, deleted } = setup();
    expect(await sendEmailBatch(deps)).toMatchObject({ read: 1, sent: 1 });
    expect(sent[0]).toMatchObject({ to: 'Student@Example.test', subject: 'Din betalning misslyckades', idempotencyKey: 'evt-1' });
    expect(deleted()).toEqual(['1']);
  });

  it('adds RFC 8058 one-click unsubscribe headers with a valid token for the kind', async () => {
    const { deps, sent } = setup();
    await sendEmailBatch(deps);
    const headers = sent[0]?.headers ?? {};
    expect(headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const url = new URL(/^<(.*)>$/.exec(headers['List-Unsubscribe'] ?? '')?.[1] ?? '');
    expect(url.origin + url.pathname).toBe('https://app.example.test/api/notifications/v1/unsubscribe');
    expect(verifyUnsubscribeToken(url.searchParams.get('token') ?? '', { current: 'unsub-secret' })).toEqual({ userId: USER, kind: 'billing' });
  });

  it('account messages carry no unsubscribe header', async () => {
    const { deps, sent } = setup({ messages: [job({ kind: null, detailType: 'user.export.ready', data: eventFixtures['user.export.ready'].data })] });
    await sendEmailBatch(deps);
    expect(sent[0]?.headers).toEqual({});
    expect(sent[0]?.text).not.toContain('http');
  });

  it('skips a kind the student switched off, a suppressed address and a tombstoned student', async () => {
    for (const state of [{ pref: false }, { suppressed: true }, { tombstoned: true }]) {
      const { deps, sent, deleted } = setup(state);
      expect(await sendEmailBatch(deps)).toMatchObject({ skipped: 1, sent: 0 });
      expect(sent).toHaveLength(0);
      expect(deleted()).toEqual(['1']);
    }
  });

  it('checks an erasure mail against later erasure events under the student lock, and drops it when it is no longer true', async () => {
    for (const detailType of ['user.deletion.requested', 'user.deletion.cancelled'] as const) {
      for (const stale of [false, true]) {
        const { deps, sent, calls, deleted } = setup({ stale, messages: [job({ kind: null, detailType, data: eventFixtures[detailType].data })] });
        expect(await sendEmailBatch(deps)).toMatchObject(stale ? { skipped: 1, sent: 0 } : { skipped: 0, sent: 1 });
        expect(deleted()).toEqual(['1']);
        const at = calls.findIndex((c) => c.text.includes('erasure_events'));
        expect(calls[at]?.values).toEqual([USER, eventFixtures[detailType].data.erasureRequestId, '2026-12-12T10:00:00Z']);
        expect(calls[at - 1]?.text).toContain('pg_advisory_xact_lock');
        expect(sent.every((e) => Object.keys(e.headers).length === 0 && !e.text.includes('http'))).toBe(true);
      }
    }
  });

  it('checks the suppression list by the normalised address hash', async () => {
    const { deps, calls } = setup();
    await sendEmailBatch(deps);
    expect(calls.find((c) => c.text.includes('suppressions'))?.values).toEqual([addressHash('student@example.test')]);
  });

  it('product email needs the product switch and marketing consent, and is off by default', async () => {
    const { deps, calls, sent } = setup({ messages: [job({ kind: 'product' })] });
    await sendEmailBatch(deps);
    expect(sent).toHaveLength(0);
    expect(calls.find((c) => c.text.includes('notifications.preferences'))?.text).toContain('product and marketing_consent');
  });

  it('sends ops email to the on-call address and drops it when none is set', async () => {
    const ops = job({ userId: null, kind: null, detailType: 'ai.spend.threshold.crossed', data: eventFixtures['ai.spend.threshold.crossed'].data });
    const withOps = setup({ messages: [ops] });
    await sendEmailBatch(withOps.deps);
    expect(withOps.sent[0]?.to).toBe('ops@example.test');
    const without = setup({ messages: [ops] }, { opsAddress: undefined });
    expect(await sendEmailBatch(without.deps)).toMatchObject({ skipped: 1 });
  });

  it('drops the job when profile has no recipient (erased, unknown or no verified address)', async () => {
    const { deps, sent, deleted } = setup({}, { recipient: async () => null });
    expect(await sendEmailBatch(deps)).toMatchObject({ skipped: 1, sent: 0 });
    expect(sent).toHaveLength(0);
    expect(deleted()).toEqual(['1']);
  });

  it('keeps the job when the recipient lookup fails, so it is retried and dead-lettered after 5 reads', async () => {
    const { deps, deleted, calls } = setup({}, { recipient: async () => Promise.reject(new Error('profile unavailable')) });
    expect(await sendEmailBatch(deps)).toMatchObject({ failed: 1 });
    expect(deleted()).toEqual([]);
    expect(calls[0]?.values).toEqual([10, 60, 5, 'notifications_email']);
  });

  it('calls the provider once while it is unavailable, and still drops a job that needs no send', async () => {
    let sends = 0;
    const { deps, deleted } = setup(
      // No preference row: product email needs marketing consent, so the third job is skipped without a send.
      { messages: [job(), job({ key: 'evt-2' }), job({ key: 'evt-3', kind: 'product' })] },
      {
        send: async () => {
          sends += 1;
          throw new EmailUnavailableError('status 503');
        },
      },
    );
    expect(await sendEmailBatch(deps)).toMatchObject({ read: 3, failed: 2, skipped: 1 });
    expect(sends).toBe(1);
    expect(deleted()).toEqual(['3']);
  });

  it('starts no send after the deadline', async () => {
    let t = 0;
    const { deps, sent } = setup({ messages: [job(), job({ key: 'evt-2' })] }, { now: () => t });
    deps.send = async (e) => {
      sent.push(e);
      t = 10;
    };
    expect(await sendEmailBatch(deps, 10)).toMatchObject({ read: 2, sent: 1 });
  });

  it('dead-letters a malformed job at once', async () => {
    const { deps, calls } = setup({ messages: [{ key: 'x', detailType: 'user.updated' }] });
    expect(await sendEmailBatch(deps)).toMatchObject({ 'dead-lettered': 1 });
    expect(calls.find((c) => c.text.includes('pgmq.send'))?.values[0]).toBe('notifications_email_dlq');
  });

  it('logs IDs and outcomes, never the address', async () => {
    const entries: unknown[] = [];
    const { deps } = setup({}, { log: (e) => void entries.push(e) });
    await sendEmailBatch(deps);
    expect(JSON.stringify(entries)).not.toContain('@');
  });
});

describe('resendSender', () => {
  const email: OutgoingEmail = { to: 'a@example.test', subject: 's', text: 't', html: 'h', headers: {}, idempotencyKey: 'k1' };

  it('posts with the idempotency key and the API key', async () => {
    const requests: RequestInit[] = [];
    const send = resendSender({ apiKey: 're_test', from: 'Formla <no-reply@example.test>', fetch: async (_url, init) => (requests.push(init ?? {}), new Response('{}')) });
    await send(email);
    const headers = requests[0]?.headers as Record<string, string>;
    expect(headers['idempotency-key']).toBe('k1');
    expect(headers['authorization']).toBe('Bearer re_test');
    expect(JSON.parse(String(requests[0]?.body))).toMatchObject({ to: ['a@example.test'], from: 'Formla <no-reply@example.test>' });
  });

  it('opens the breaker after 5 provider failures and closes it after 30 s', async () => {
    let t = 0;
    let calls = 0;
    const send = resendSender({ apiKey: 'k', from: 'f', now: () => t, fetch: async () => (calls++, new Response('', { status: 503 })) });
    for (let i = 0; i < 5; i++) await expect(send(email)).rejects.toBeInstanceOf(EmailUnavailableError);
    await expect(send(email)).rejects.toThrow('breaker open');
    expect(calls).toBe(5);
    t = 30_000;
    await expect(send(email)).rejects.toThrow('status 503');
    expect(calls).toBe(6);
  });

  it('treats a 409 for the same key as sent, and a 4xx as a failure that does not open the breaker', async () => {
    const conflict = resendSender({ apiKey: 'k', from: 'f', fetch: async () => new Response('', { status: 409 }) });
    await expect(conflict(email)).resolves.toBeUndefined();
    const bad = resendSender({ apiKey: 'k', from: 'f', fetch: async () => new Response('', { status: 422 }) });
    for (let i = 0; i < 6; i++) await expect(bad(email)).rejects.toThrow('status 422');
  });

  it('sends nothing without an API key or a sender address', async () => {
    let calls = 0;
    const fetch = async () => (calls++, new Response('{}'));
    for (const config of [{ apiKey: '', from: 'f' }, { apiKey: 'k', from: ' ' }]) {
      await expect(resendSender({ ...config, fetch })(email)).rejects.toBeInstanceOf(EmailUnavailableError);
    }
    expect(calls).toBe(0);
  });

  it('maps a timeout to unavailable', async () => {
    const send = resendSender({ apiKey: 'k', from: 'f', fetch: async () => Promise.reject(Object.assign(new Error('t'), { name: 'TimeoutError' })) });
    await expect(send(email)).rejects.toBeInstanceOf(EmailUnavailableError);
  });
});
