// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '../../../i18n/config';
import { dashboardMessages } from '../../dashboard/messages';
import { ExamResults } from './exam-results';
import { insightMessages } from './messages';

const topics = new Map([
  ['T1', { title: 'Limits', courseId: 'C' }],
  ['T2', { title: 'Integrals', courseId: 'C' }],
  ['T3', { title: 'Series', courseId: 'C', hasExercises: false }],
]);
const results = [
  { date: '2026-12-01', share: 0.4, passed: false },
  { date: '2026-12-20', share: 0.8, passed: true },
];
const html = (locale: 'en' | 'sv', r: Parameters<typeof ExamResults>[0]['results'], lost: Parameters<typeof ExamResults>[0]['lost'], open?: string[]) =>
  renderToStaticMarkup(<ExamResults results={r} lost={lost} topics={topics as never} open={open} locale={locale} m={dashboardMessages(locale)} />);

describe('ExamResults', () => {
  it.each([undefined, []])('shows nothing without a final result (%j)', (r) => {
    expect(html('en', r, [{ topicId: 'T1', lostPoints: 3 }])).toBe('');
  });

  it.each(LOCALES)('names the chart in words, with the weakest topic first as a link to its practice (%s)', (locale) => {
    const m = dashboardMessages(locale);
    const doc = new DOMParser().parseFromString(html(locale, results, [{ topicId: 'T2', lostPoints: 5 }, { topicId: 'T1', lostPoints: 2 }, { topicId: 'GONE', lostPoints: 1 }]), 'text/html');
    expect(doc.querySelector('svg')?.getAttribute('aria-label')).toMatch(/^2 /);
    expect(doc.querySelector('h3')?.textContent).toBe(m.practiseHeading);
    // Real links in the order of the points lost; an unknown topic is left out.
    expect([...doc.querySelectorAll('a')].map((a) => `${a.textContent} ${a.getAttribute('href')}`)).toEqual([`Integrals /${locale}/practice/C/T2`, `Limits /${locale}/practice/C/T1`]);
    expect([...doc.querySelectorAll('circle title')].map((t) => t.textContent)).toEqual([expect.stringContaining(m.notPassed), expect.stringContaining(`80 %, ${m.passed}`)]);
    expect(doc.querySelectorAll('circle[data-passed="false"]')).toHaveLength(1);
  });

  it.each(LOCALES)('says in words whether the latest result passed, and keys the dots (%s)', (locale) => {
    const m = dashboardMessages(locale);
    const doc = new DOMParser().parseFromString(html(locale, results.toReversed(), []), 'text/html');
    expect(doc.querySelector('p')?.textContent).toBe(`40 ${m.examLatest(false)}`);
    // Every result in a table; the label of the chart stays short.
    expect([...doc.querySelectorAll('tbody td')].map((td) => td.textContent)).toEqual([`80 %, ${m.passed}`, `40 %, ${m.notPassed}`]);
    expect(doc.querySelector('table')?.getAttribute('aria-label')).toBe(m.examsHeading);
    expect(doc.body.textContent).toContain(m.examsKey);
  });

  it('shows one result as a sentence without a chart, and no practice block without topics', () => {
    const doc = new DOMParser().parseFromString(html('en', results.slice(1), []), 'text/html');
    expect(doc.querySelector('p')?.textContent).toBe('80 % in your latest exam, passed');
    expect(doc.querySelector('svg')).toBeNull();
    expect(doc.querySelector('h3')).toBeNull();
  });

  it('keeps only the latest result open when it folds, and folds nothing when there is no more', () => {
    const folded = (n: number) => new DOMParser().parseFromString(renderToStaticMarkup(<ExamResults fold results={results.slice(n)} lost={[]} topics={topics as never} locale="en" m={dashboardMessages('en')} />), 'text/html');
    expect(folded(0).querySelector('section > details > summary')?.textContent).toBe(insightMessages('en').details);
    expect(folded(0).querySelector('section > p')?.textContent).toContain('80 % in your latest exam');
    expect(folded(1).querySelector('details')).toBeNull();
  });

  it('names a topic without exercises without a link, unless a recommendation opens one; with no link at all it points to the mistakes', () => {
    const lost = [{ topicId: 'T3', lostPoints: 2 }];
    const plain = new DOMParser().parseFromString(html('en', results, lost), 'text/html');
    expect(plain.querySelector('.qm-dash-topics')?.textContent).toBe('Series (no exercises yet)');
    expect([...plain.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/en/mistakes']);
    const opened = new DOMParser().parseFromString(html('en', results, lost, ['T3']), 'text/html');
    expect([...opened.querySelectorAll('a')].map((a) => a.getAttribute('href'))).toEqual(['/en/practice/C/T3']);
  });
});
