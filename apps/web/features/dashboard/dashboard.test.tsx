import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { call, progressLine, studyHref } from './api';
import { Progress } from './dashboard-view';
import { dashboardMessages } from './messages';

describe('progressLine', () => {
  it('maps mastery 0–1 onto the chart box, clamping stray values', () => {
    expect(progressLine([{ mastery: 0 }, { mastery: 0.5 }, { mastery: 1.2 }], 100, 50)).toBe('0.0,50.0 50.0,25.0 100.0,0.0');
    expect(progressLine([{ mastery: 0.25 }], 100, 40)).toBe('0.0,30.0');
    expect(progressLine([], 100, 40)).toBe('');
  });
});

describe('Progress', () => {
  const chart = (points: { date: string; mastery: number }[]) => renderToStaticMarkup(<Progress points={points} locale="sv" m={dashboardMessages('sv')} />);

  it('shows the latest mastery with a local decimal, and describes the line in words', () => {
    const html = chart([{ date: '2026-12-01', mastery: 0.41 }, { date: '2026-12-22', mastery: 0.733 }]);
    expect(html).toContain('73<small>,3</small>');
    expect(html).toContain('aria-label="Behärskning från 1 dec. 2026 till 22 dec. 2026: 41 % till 73 %"');
  });

  it('gives each of many days its own pointer band', () => {
    const html = chart(Array.from({ length: 90 }, (_, i) => ({ date: new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), mastery: 0.5 })));
    const bands = [...html.matchAll(/<rect x="([-\d.]+)" width="([\d.]+)"/g)].map((b) => [Number(b[1]), Number(b[2])] as const);
    expect(bands).toHaveLength(90);
    expect(bands[0]?.[0]).toBe(0);
    expect((bands[89]?.[0] ?? 0) + (bands[89]?.[1] ?? 0)).toBeCloseTo(600, 6);
    bands.slice(1).forEach(([x], i) => expect(x).toBeCloseTo((bands[i]?.[0] ?? 0) + (bands[i]?.[1] ?? 0), 6));
  });

  it('shows one day as a point without an area, and no days as a hint', () => {
    const one = chart([{ date: '2026-12-22', mastery: 1 }]);
    expect(one).toContain('100<small>,0</small>');
    expect(one).not.toContain('<polygon');
    expect(chart([])).toBe(`<p>${dashboardMessages('sv').noProgress}</p>`);
  });
});

describe('studyHref', () => {
  it('sends lessons to the courses and exams or exercises to the exams', () => {
    expect(studyHref('sv', { type: 'lesson' })).toBe('/sv/courses');
    expect(studyHref('en', { type: 'exam' })).toBe('/en/exams');
    expect(studyHref('en', { type: 'exercise' })).toBe('/en/exams');
  });
});

describe('call', () => {
  it('reads a dashboard and posts a dismissal same-origin', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{"items":[]}', { status: 200 }));
    expect(await call('/recommendations', {}, fetchImpl)).toEqual({ ok: true, body: { items: [] } });
    await call('/recommendations/R/dismiss', { method: 'POST', body: '{"snoozeDays":1}' }, fetchImpl);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe('/api/adaptive/v1/recommendations/R/dismiss');
    expect(fetchImpl.mock.calls[1]?.[1]).toMatchObject({ method: 'POST', credentials: 'same-origin' });
  });

  it('reports failures without throwing', async () => {
    expect(await call('/dashboard', {}, vi.fn<typeof fetch>(async () => new Response(null, { status: 503 })))).toEqual({ ok: false, status: 503 });
    expect(await call('/dashboard', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, status: 0 });
  });
});

describe('dashboard messages', () => {
  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map(dashboardMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
  });
});
