import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText, plannerApi } from './api';
import { CalendarFeedBody, type FeedView } from './calendar-feed';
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
  const render = (feed: FeedView, url?: string) =>
    renderToStaticMarkup(<CalendarFeedBody m={m} locale="en" feed={feed} url={url} busy={false} onLoad={noop} onCreate={noop} onCopy={noop} onRemove={noop} />);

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

  it('shows only a short note and a retry when the feed cannot be read', () => {
    const html = render('failed');
    expect(html).toContain(m.feedUnavailable);
    expect(html).toContain(m.retry);
    expect(html).not.toContain(m.feedCreate);
  });
});
