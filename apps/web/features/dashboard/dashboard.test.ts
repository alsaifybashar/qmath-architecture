import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { call, progressLine, studyHref } from './api';
import { dashboardMessages } from './messages';

describe('progressLine', () => {
  it('maps mastery 0–1 onto the chart box, clamping stray values', () => {
    expect(progressLine([{ mastery: 0 }, { mastery: 0.5 }, { mastery: 1.2 }], 100, 50)).toBe('0.0,50.0 50.0,25.0 100.0,0.0');
    expect(progressLine([{ mastery: 0.25 }], 100, 40)).toBe('0.0,30.0');
    expect(progressLine([], 100, 40)).toBe('');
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
