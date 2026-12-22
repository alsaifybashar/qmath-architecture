import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText, plannerApi, type IcalFeedState } from './api';
import { CalendarFeedBody } from './calendar-feed';
import { NO_FEED, createLink, loadFeed, removeLink, type FeedPanel } from './feed-actions';
import { plannerMessages } from './messages';

const URL_ONCE = 'https://app.example/api/planner/v1/ical/secret-token.ics';

afterEach(() => vi.unstubAllGlobals());

describe('the calendar feed client', () => {
  it('reads, creates and removes the feed on the contract route', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (_url, init) =>
      init?.method === 'POST' ? new Response(JSON.stringify({ url: URL_ONCE }), { status: 201 }) : init?.method === 'DELETE' ? new Response(null, { status: 204 }) : new Response('{"exists":false}'),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await plannerApi.feed()).toEqual({ ok: true, body: { exists: false } });
    expect(await plannerApi.createFeed()).toEqual({ ok: true, body: { url: URL_ONCE } });
    expect(await plannerApi.removeFeed()).toEqual({ ok: true, body: undefined });
    expect(fetchMock.mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      ['/api/planner/v1/ical-feed', undefined],
      ['/api/planner/v1/ical-feed', 'POST'],
      ['/api/planner/v1/ical-feed', 'DELETE'],
    ]);
  });

  it('reports a refusal and a network failure without throwing', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => new Response('{}', { status: 503 })));
    expect(await plannerApi.createFeed()).toEqual({ ok: false, status: 503 });
    vi.stubGlobal('fetch', vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }));
    expect(await plannerApi.removeFeed()).toEqual({ ok: false, status: 0 });
  });
});

describe('copyText', () => {
  it('copies, and says so when the browser refuses or has no clipboard', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    expect(await copyText(URL_ONCE)).toBe(true);
    expect(writeText).toHaveBeenCalledWith(URL_ONCE);
    vi.stubGlobal('navigator', { clipboard: { writeText: async () => { throw new Error('denied'); } } });
    expect(await copyText(URL_ONCE)).toBe(false);
    vi.stubGlobal('navigator', {});
    expect(await copyText(URL_ONCE)).toBe(false);
  });
});

describe('CalendarFeedBody', () => {
  const m = plannerMessages('en');
  const noop = () => {};
  const render = (feed: FeedPanel['feed'], url?: string) =>
    renderToStaticMarkup(<CalendarFeedBody m={m} locale="en" panel={{ ...NO_FEED, feed, url }} onLoad={noop} onCreate={noop} onCopy={noop} onHide={noop} onRemove={noop} />);

  it('offers a first link and says it is secret', () => {
    const html = render({ exists: false });
    expect(html).toContain(m.feedPrivate);
    expect(html).toContain(`>${m.feedCreate}<`);
    expect(html).not.toContain(m.feedRemove);
  });

  it('warns that a new link stops the old one, which is not shown again', () => {
    const html = render({ exists: true, createdAt: '2026-12-20T09:00:00Z' });
    expect(html).toContain(m.feedExists);
    expect(html).toContain(m.feedReplace);
    expect(html).toContain(m.feedRemove);
    expect(html).not.toContain('<input');
  });

  it('shows a new link once, in a read-only field', () => {
    const html = render({ exists: true }, URL_ONCE);
    expect(html).toMatch(/<input[^>]*readOnly=""/i);
    expect(html.split(URL_ONCE)).toHaveLength(2);
    expect(html).toContain(m.feedOnce);
    expect(html).toContain(m.feedCopy);
  });

  it('offers only a retry when the feed cannot be read', () => {
    const html = render('failed');
    expect(html).toContain(m.retry);
    expect(html).not.toContain(m.feedCreate);
  });
});

describe('the calendar panel', () => {
  const down = { ok: false, status: 503 } as const;
  const apiWith = (over: Partial<Record<'feed' | 'createFeed' | 'removeFeed', unknown>>) => {
    const api = { feed: vi.fn(async () => over.feed ?? down), createFeed: vi.fn(async () => over.createFeed ?? down), removeFeed: vi.fn(async () => over.removeFeed ?? down) };
    return api as unknown as typeof plannerApi & typeof api;
  };
  const state = (exists: boolean) => ({ ok: true, body: { exists } satisfies IcalFeedState });
  const after = async (action: typeof createLink, panel: FeedPanel, api: typeof plannerApi) => {
    const seen: FeedPanel[] = [];
    await action(panel, (p) => void seen.push(p), api);
    return seen;
  };
  const shown: FeedPanel = { ...NO_FEED, feed: { exists: true }, url: URL_ONCE };

  it('shows a created link, and ignores a second press while busy', async () => {
    const api = apiWith({ createFeed: { ok: true, body: { url: URL_ONCE } } });
    expect((await after(createLink, { ...NO_FEED, feed: { exists: false } }, api)).at(-1)).toEqual(shown);
    expect(await after(createLink, { ...shown, busy: true }, api)).toEqual([]);
    expect(await after(removeLink, { ...shown, busy: true }, api)).toEqual([]);
    expect(api.createFeed).toHaveBeenCalledTimes(1);
  });

  it('reads the state again after a failed create, and stays busy until then', async () => {
    const seen = await after(createLink, { ...NO_FEED, feed: { exists: false } }, apiWith({ feed: state(true) }));
    expect(seen.map((p) => p.busy)).toEqual([true, false]);
    expect(seen.at(-1)).toEqual({ feed: { exists: true }, url: undefined, notice: 'feedCreateFailed', busy: false });
  });

  it('drops the link once removed, also when only the answer was lost', async () => {
    const removed = { feed: { exists: false }, url: undefined, notice: 'feedRemoved', busy: false };
    expect((await after(removeLink, shown, apiWith({ removeFeed: { ok: true } }))).at(-1)).toEqual(removed);
    expect((await after(removeLink, shown, apiWith({ feed: state(false) }))).at(-1)).toEqual(removed);
  });

  it('keeps a link that was not removed', async () => {
    expect((await after(removeLink, shown, apiWith({ feed: state(true) }))).at(-1)).toEqual({ ...shown, notice: 'failed' });
    expect((await after(removeLink, shown, apiWith({}))).at(-1)).toMatchObject({ url: URL_ONCE, notice: 'failed' });
  });

  it('says again that the feed is unavailable after a failed retry', async () => {
    const seen = await after(loadFeed, { ...NO_FEED, feed: 'failed', notice: 'feedUnavailable' }, apiWith({}));
    expect(seen.map((p) => p.notice)).toEqual([undefined, 'feedUnavailable']);
  });
});
