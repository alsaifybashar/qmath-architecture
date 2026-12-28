// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { ExamResults } from './exam-results';
import { dashboardMessages } from './messages';

const topics = new Map([
  ['T1', { title: 'Limits', courseId: 'C' }],
  ['T2', { title: 'Integrals', courseId: 'C' }],
]);
const results = [
  { date: '2026-12-01', share: 0.4, passed: false },
  { date: '2026-12-20', share: 0.8, passed: true },
];
const html = (locale: 'en' | 'sv', r: Parameters<typeof ExamResults>[0]['results'], lost: Parameters<typeof ExamResults>[0]['lost']) =>
  renderToStaticMarkup(<ExamResults results={r} lost={lost} topics={topics as never} locale={locale} m={dashboardMessages(locale)} />);

describe('ExamResults', () => {
  it.each([undefined, []])('shows nothing without a final result (%j)', (r) => {
    expect(html('en', r, [{ topicId: 'T1', lostPoints: 3 }])).toBe('');
  });

  it.each(LOCALES)('names the chart in words, with the weakest topic first as a link to its practice (%s)', (locale) => {
    const m = dashboardMessages(locale);
    const doc = new DOMParser().parseFromString(html(locale, results, [{ topicId: 'T2', lostPoints: 5 }, { topicId: 'T1', lostPoints: 2 }, { topicId: 'GONE', lostPoints: 1 }]), 'text/html');
    expect(doc.querySelector('svg')?.getAttribute('aria-label')).toMatch(/2 .*40 % .*80 %/);
    expect(doc.querySelector('h3')?.textContent).toBe(m.practiseHeading);
    // Real links in the order of the points lost; an unknown topic is left out.
    expect([...doc.querySelectorAll('a')].map((a) => `${a.textContent} ${a.getAttribute('href')}`)).toEqual([`Integrals /${locale}/practice/C/T2`, `Limits /${locale}/practice/C/T1`]);
    expect([...doc.querySelectorAll('circle title')].map((t) => t.textContent)).toEqual([expect.stringContaining(m.notPassed), expect.stringContaining(`80 %, ${m.passed}`)]);
    expect(doc.querySelectorAll('circle[data-passed="false"]')).toHaveLength(1);
  });

  it('draws one result as a point and omits the practice block without topics', () => {
    const doc = new DOMParser().parseFromString(html('en', results.slice(1), []), 'text/html');
    expect(doc.querySelectorAll('circle')).toHaveLength(1);
    expect(doc.querySelector('polyline')).toBeNull();
    expect(doc.querySelector('h3')).toBeNull();
  });
});
