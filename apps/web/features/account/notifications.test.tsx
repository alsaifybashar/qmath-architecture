import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { accountMessages } from './messages';
import { loadPreferences, savePreferences, type Preferences } from './notification-preferences';
import { NotificationSettings } from './notifications';

const stored: Preferences = { reminders: true, digest: true, achievements: false, examResults: true, billing: false, product: true };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe('email choices', () => {
  it('replaces the shown kinds and sends every hidden one back as it is stored now', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(200, stored))
      .mockImplementationOnce(async (_url, init) => new Response(String(init?.body)));
    const staleHidden = { ...stored, billing: true, product: false, digest: false };
    expect(await savePreferences(staleHidden, fetchImpl)).toEqual({ ok: true, status: 200, body: { ...stored, digest: false } });
    expect(fetchImpl.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ['/api/notifications/v1/preferences', undefined],
      ['/api/notifications/v1/preferences', 'PUT'],
    ]);
  });

  it('writes nothing when the stored kinds cannot be read', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => json(503, { code: 'MAINTENANCE' }));
    expect(await savePreferences(stored, fetchImpl)).toMatchObject({ ok: false, problem: { status: 503 } });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports a refused save and a network failure without throwing', async () => {
    const refused = vi.fn<typeof fetch>().mockResolvedValueOnce(json(200, stored)).mockResolvedValueOnce(json(400, {}));
    expect(await savePreferences(stored, refused)).toMatchObject({ ok: false, problem: { status: 400 } });
    expect(await loadPreferences(vi.fn<typeof fetch>().mockRejectedValue(new TypeError('offline')))).toEqual({ ok: false, problem: { status: 0 } });
  });

  it('renders on the server as a loading section, without calling the module', () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const html = renderToStaticMarkup(<NotificationSettings m={accountMessages('sv')} />);
    expect(html).toContain('<p role="status">Laddar dina val…</p>');
    expect(html).not.toContain('<form');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
