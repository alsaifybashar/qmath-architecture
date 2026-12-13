import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { appendPage, call, inboxHref, type Notification } from './api';
import { inboxMessages } from './messages';

describe('inboxHref', () => {
  it('follows same-site paths only and adds the locale when missing', () => {
    expect(inboxHref('/exams/01JG0000000000000000000E01/result', 'sv')).toBe('/sv/exams/01JG0000000000000000000E01/result');
    expect(inboxHref('/en/planner', 'sv')).toBe('/en/planner');
    expect(inboxHref('/sv?tab=1', 'en')).toBe('/sv?tab=1');
    expect(inboxHref(undefined, 'en')).toBeUndefined();
    expect(inboxHref('https://evil.example/', 'en')).toBeUndefined();
    expect(inboxHref('//evil.example/x', 'en')).toBeUndefined();
    expect(inboxHref('/\\evil.example', 'en')).toBeUndefined();
    expect(inboxHref('/\t/evil.example', 'en')).toBeUndefined();
    expect(inboxHref('javascript:alert(1)', 'en')).toBeUndefined();
  });
});

describe('appendPage', () => {
  const n = (id: string): Notification => ({ notificationId: id, kind: 'reminders', title: { en: id, sv: id }, body: { en: '', sv: '' }, read: false, createdAt: '2026-12-13T08:00:00Z' });

  it('appends only rows not already shown', () => {
    expect(appendPage([n('3'), n('2')], [n('2'), n('1')]).map((x) => x.notificationId)).toEqual(['3', '2', '1']);
    expect(appendPage([n('1')], [])).toHaveLength(1);
  });
});

describe('call', () => {
  it('reads a page and posts read marks same-origin, without throwing on failure', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{"items":[],"nextCursor":null}', { status: 200 }));
    expect(await call('/inbox?limit=20', {}, fetchImpl)).toEqual({ ok: true, body: { items: [], nextCursor: null } });
    expect(fetchImpl.mock.calls[0]?.[0]).toBe('/api/notifications/v1/inbox?limit=20');
    expect(await call('/inbox/read-all', { method: 'POST' }, vi.fn<typeof fetch>(async () => new Response(null, { status: 204 })))).toEqual({ ok: true, body: undefined });
    expect(await call('/inbox', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, status: 0 });
  });
});

describe('inbox messages', () => {
  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map(inboxMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
  });
});
