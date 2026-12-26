import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import type { PlannerItem } from '../planner/api';
import { courseTopics, daysLeft, loadExam, loadMastery } from './api';
import { readinessMessages } from './messages';
import { ReadinessCard } from './readiness';

const m = readinessMessages('en');
const now = new Date(2027, 0, 10, 12, 0);
const at = (day: number, hour = 9) => new Date(2027, 0, day, hour).toISOString();
const exam = (over: Partial<PlannerItem> = {}): PlannerItem => ({ itemId: 'I', type: 'examDate', title: 'Final', dueAt: at(20), courseId: 'C', reminders: [], completed: false, ...over });
const course = (n: number) => ({ courseId: 'C', title: 'Calculus', premium: false, topics: Array.from({ length: n }, (_, i) => ({ topicId: `T${i}`, title: `Topic ${i}` })) });
const catalog = (n = 4) => ({ state: 'ok' as const, data: { locale: 'en' as const, courses: [course(n)] } });
const render = (over: Partial<Parameters<typeof ReadinessCard>[0]> = {}) =>
  renderToStaticMarkup(<ReadinessCard locale="en" catalog={catalog()} exam={exam()} mastery={new Map()} now={now} onChoose={() => {}} {...over} />);

describe('loadExam', () => {
  const load = (...items: PlannerItem[]) => loadExam(now, async () => ({ ok: true, body: { items } }));

  it('takes the nearest exam ahead, not a passed or a finished one', async () => {
    const items = [exam({ itemId: 'later' }), exam({ itemId: 'passed', dueAt: at(9) }), exam({ itemId: 'done', dueAt: at(11), completed: true }), exam({ itemId: 'next', dueAt: at(12) })];
    expect(await load(...items)).toMatchObject({ itemId: 'next' });
  });

  it('has none when the only date has passed, also earlier today', async () => {
    expect(await load(exam({ dueAt: at(9) }))).toBe('none');
    expect(await load(exam({ dueAt: at(10, 11) }))).toBe('none');
    expect(await load()).toBe('none');
  });

  it('asks the planner only for exam dates ahead', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{"items":[]}'));
    vi.stubGlobal('fetch', fetchImpl);
    try {
      await loadExam(now);
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(`/api/planner/v1/items?type=examDate&from=${encodeURIComponent(now.toISOString())}`);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('tells a planner that is down from a signed-out visitor', async () => {
    expect(await loadExam(now, async () => ({ ok: false, status: 503 }))).toBe('failed');
    expect(await loadExam(now, async () => ({ ok: true, body: undefined as never }))).toBe('failed');
    expect(await loadExam(now, async () => ({ ok: false, status: 401 }))).toBe('signedOut');
  });
});

describe('loadMastery', () => {
  it('maps mastery by topic, and fails when adaptive is down', async () => {
    expect(await loadMastery(async () => ({ ok: true, body: { items: [{ topicId: 'T1', mastery: 0.5 }] } }))).toEqual(new Map([['T1', 0.5]]));
    expect(await loadMastery(async () => ({ ok: false, status: 503 }))).toBe('failed');
    expect(await loadMastery(async () => ({ ok: true, body: undefined as never }))).toBe('failed');
  });
});

describe('daysLeft', () => {
  it('counts calendar days, not 24-hour periods, also over a change of the clock', () => {
    expect(daysLeft(at(10, 23), now)).toBe(0);
    expect(daysLeft(at(11, 1), now)).toBe(1);
    expect(daysLeft(new Date(2027, 3, 10, 0, 30).toISOString(), now)).toBe(90);
  });
});

describe('courseTopics', () => {
  it('puts weak topics first, then those not started, the half-learnt and the strong ones', () => {
    const topics = courseTopics(course(6), new Map([['T0', 0.9], ['T1', 0.3], ['T3', 0.6], ['T4', 0.1], ['T5', 0.7], ['OTHER', 0]]));
    expect(topics.map((t) => [t.topicId, t.status])).toEqual([
      ['T4', 'practice'],
      ['T1', 'practice'],
      ['T2', 'new'],
      ['T3', 'practice'],
      ['T5', 'strong'],
      ['T0', 'strong'],
    ]);
  });
});

describe('ReadinessCard', () => {
  it('shows the days left and links the topics to their practice', () => {
    const html = render({ mastery: new Map([['T0', 0.8], ['T2', 0.2]]) });
    expect(html).toContain(`<span class="qm-number">10</span> ${m.daysLeft(10)}`);
    expect([...html.matchAll(/<a href="([^"]+)">/g)].map((l) => l[1])).toEqual(['T2', 'T1', 'T3', 'T0'].map((t) => `/en/practice/C/${t}`));
    for (const status of Object.values(m.status)) expect(html).toContain(status);
    expect(html).not.toContain('<details');
  });

  it('folds a long list after 5 topics', () => {
    const [shown, folded] = render({ catalog: catalog(8) }).split('<details>');
    expect(shown?.match(/<li>/g)).toHaveLength(5);
    expect(folded?.match(/<li>/g)).toHaveLength(3);
    expect(folded).toContain(m.moreTopics(3));
  });

  it('says that the exam is today', () => {
    const html = render({ exam: exam({ dueAt: at(10, 15) }) });
    expect(html).toContain(m.daysLeft(0));
    expect(html).not.toContain('qm-number');
  });

  it('links to the planner without an exam date, in both languages', () => {
    for (const locale of LOCALES) {
      const html = render({ locale, exam: 'none' });
      expect(html).toContain(`<a href="/${locale}/planner">${readinessMessages(locale).addExam}</a>`);
    }
  });

  it('keeps the days left with adaptive or the catalogue down', () => {
    for (const over of [{ mastery: 'failed' as const }, { catalog: { state: 'error' as const } }]) {
      const html = render(over);
      expect(html).toContain('<span class="qm-number">10</span>');
      expect(html).toContain(m.topicsUnavailable);
      expect(html).not.toContain('<li>');
    }
  });

  it('shows the days left while the topics load', () => {
    const html = render({ mastery: undefined });
    expect(html).toContain('<span class="qm-number">10</span>');
    expect(html).not.toContain(m.topicsUnavailable);
  });

  it('says so with the planner down, and leaves a signed-out visitor to the dashboard', () => {
    expect(render({ exam: 'failed' })).toContain(m.examUnavailable);
    expect(render({ exam: 'signedOut' })).toBe('');
  });

  it('lets the student change a wrong course when there is another', () => {
    const other = { ...course(1), courseId: 'B', title: 'Algebra' };
    expect(render()).not.toContain(m.changeCourse);
    const html = render({ catalog: { state: 'ok', data: { locale: 'en', courses: [other, course(1)] } } });
    expect(html).toContain(`<summary>${m.changeCourse}</summary>`);
    expect(html).toContain('<option value="C" selected="">Calculus</option>');
  });

  it('asks for the course when the exam date has none, or one that is not listed', () => {
    const { courseId: _, ...without } = exam();
    for (const item of [without, exam({ courseId: 'GONE' })]) {
      const html = render({ exam: item, saving: 'failed' });
      expect(html).toContain('<option value="C" selected="">Calculus</option>');
      expect(html).toMatch(/<label>Course <select/);
      expect(html).toContain(`<p role="alert">${m.saveFailed}</p>`);
      expect(html).not.toContain('<li>');
    }
  });
});

describe('readiness messages', () => {
  it('has every string in both locales', () => {
    const [en, sv] = LOCALES.map(readinessMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
  });
});
