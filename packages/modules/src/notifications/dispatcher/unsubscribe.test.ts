import { MaintenanceChecker, ProblemError } from '@qmath/server';
import { describe, expect, it } from 'vitest';
import { fakeDb } from '../../fake-db.test-helper.js';
import { createUnsubscribe, unsubscribeToken, verifyUnsubscribeToken } from './unsubscribe.js';

const USER = '01JF8Z3K5M7Q9R2T4V6X8Y0A1B';
const URL_ = 'https://app.example.test/api/notifications/v1/unsubscribe';

describe('unsubscribe tokens', () => {
  const token = unsubscribeToken('s1', USER, 'reminders');

  it('round-trip and accept the previous secret during a rotation', () => {
    expect(verifyUnsubscribeToken(token, { current: 's1' })).toEqual({ userId: USER, kind: 'reminders' });
    expect(verifyUnsubscribeToken(token, { current: 's2', previous: 's1' })).toEqual({ userId: USER, kind: 'reminders' });
  });

  it('reject a wrong secret, a changed user or kind, an unknown kind and an empty secret', () => {
    expect(verifyUnsubscribeToken(token, { current: 's2' })).toBeUndefined();
    expect(verifyUnsubscribeToken(token.replace(USER, '01JF8Z3K5M7Q9R2T4V6X8Y0A1C'), { current: 's1' })).toBeUndefined();
    expect(verifyUnsubscribeToken(token.replace('reminders', 'billing'), { current: 's1' })).toBeUndefined();
    expect(verifyUnsubscribeToken(unsubscribeToken('s1', USER, 'constructor' as never), { current: 's1' })).toBeUndefined();
    expect(verifyUnsubscribeToken(unsubscribeToken('', USER, 'reminders'), { current: '' })).toBeUndefined();
    expect(verifyUnsubscribeToken('garbage', { current: 's1' })).toBeUndefined();
  });
});

function setup(options: { tombstoned?: boolean; maintenance?: boolean } = {}) {
  const { db, calls } = fakeDb((text) => (text.includes('tombstones') && options.tombstoned ? [{}] : []));
  const handler = createUnsubscribe({
    db,
    maintenance: new MaintenanceChecker({ module: 'notifications', load: async () => ({ enabled: options.maintenance ?? false, until: null }) }),
    secrets: () => ({ current: 's1' }),
  });
  return { handler, calls };
}

describe('POST /v1/unsubscribe', () => {
  const token = unsubscribeToken('s1', USER, 'examResults');

  it('switches the kind off from a JSON body, as the system actor', async () => {
    const { handler, calls } = setup();
    const res = await handler(new Request(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }));
    expect(res.status).toBe(204);
    const write = calls.find((c) => c.text.includes('insert into notifications.preferences'));
    expect(write?.text).toContain('exam_results = false');
    expect(write?.values).toEqual([USER]);
    expect(write?.actor).toEqual({ kind: 'system' });
  });

  it('accepts an RFC 8058 one-click POST with the token in the URL', async () => {
    const { handler, calls } = setup();
    const res = await handler(
      new Request(`${URL_}?token=${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'List-Unsubscribe=One-Click',
      }),
    );
    expect(res.status).toBe(204);
    expect(calls.some((c) => c.text.includes('insert into notifications.preferences'))).toBe(true);
  });

  it('answers 401 for a bad token and writes nothing', async () => {
    const { handler, calls } = setup();
    const bad = handler(new Request(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: `${token}x` }) }));
    await expect(bad).rejects.toMatchObject({ status: 401 });
    expect(calls).toHaveLength(0);
  });

  it('does not recreate preferences for an erased student', async () => {
    const { handler, calls } = setup({ tombstoned: true });
    const res = await handler(new Request(URL_, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }));
    expect(res.status).toBe(204);
    expect(calls.some((c) => c.text.includes('insert'))).toBe(false);
  });

  it('answers 503 MAINTENANCE while the module is in maintenance', async () => {
    const { handler } = setup({ maintenance: true });
    const err = await handler(new Request(URL_, { method: 'POST', body: JSON.stringify({ token }) })).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProblemError);
    expect(err).toMatchObject({ status: 503 });
  });
});
