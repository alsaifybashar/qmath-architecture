import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import type { PlannerItem } from '../planner/api';
import { courseTopics, daysLeft, loadExam, loadLearner, saveCourse, type Learner } from './api';
import { dashboardMessages } from '../dashboard/messages';
import { readinessMessages } from './messages';
import { ReadinessCard } from './readiness';

const m = readinessMessages('en');
const now = new Date(2027, 0, 10, 12, 0);
const at = (day: number, hour = 9) => new Date(2027, 0, day, hour).toISOString();
const exam = (over: Partial<PlannerItem> = {}): PlannerItem => ({ itemId: 'I', type: 'examDate', title: 'Final', dueAt: at(20), courseId: 'C', reminders: [], completed: false, ...over });
const course = (n: number) => ({ courseId: 'C', title: 'Calculus', premium: false, topics: Array.from({ length: n }, (_, i) => ({ topicId: `T${i}`, title: `Topic ${i}` })) });
const withExercises = (...has: (boolean | undefined)[]) => ({ ...course(0), topics: has.map((h, i) => ({ topicId: `T${i}`, title: `Topic ${i}`, ...(h === undefined ? {} : { hasExercises: h }) })) });
const catalog = (n = 4) => ({ state: 'ok' as const, data: { locale: 'en' as const, courses: [course(n)] } });
const learner = (mastery: [string, number][] = [], ...open: string[]): Learner => ({ mastery: new Map(mastery), open });
const render = (over: Partial<Parameters<typeof ReadinessCard>[0]> = {}) =>
  renderToStaticMarkup(<ReadinessCard locale="en" catalog={catalog()} exam={exam()} learner={learner()} now={now} onChoose={() => {}} {...over} />);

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

  it('keeps an exam at 00:00, which has no known time, for its whole day', async () => {
    expect(await load(exam({ dueAt: at(10, 0) }))).toMatchObject({ dueAt: at(10, 0) });
    expect(await load(exam({ dueAt: at(9, 0) }))).toBe('none');
  });

  it('asks the planner only for exam dates ahead', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response('{"items":[]}'));
    vi.stubGlobal('fetch', fetchImpl);
    try {
      await loadExam(now);
      expect(fetchImpl.mock.calls[0]?.[0]).toBe(`/api/planner/v1/items?type=examDate&from=${encodeURIComponent(at(10, 0))}`);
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

describe('saveCourse', () => {
  const next = exam({ itemId: 'NEXT' });
  const save = (r: Awaited<ReturnType<NonNullable<Parameters<typeof saveCourse>[3]>>>) => saveCourse('I', 'C', now, async () => r, async () => next);

  it('shows the exam as the planner has it, with a date moved elsewhere', async () => {
    expect(await save({ ok: true, body: exam({ dueAt: at(25) }) })).toMatchObject({ itemId: 'I', dueAt: at(25) });
  });

  it('goes on to the next exam when this one was finished, moved into the past or deleted elsewhere', async () => {
    expect(await save({ ok: true, body: exam({ completed: true }) })).toBe(next);
    expect(await save({ ok: true, body: exam({ dueAt: at(9) }) })).toBe(next);
    expect(await save({ ok: false, status: 404 })).toBe(next);
  });

  it('reports a failure when the planner still lists the exam it did not find', async () => {
    expect(await saveCourse('NEXT', 'C', now, async () => ({ ok: false, status: 404 }), async () => next)).toBeUndefined();
  });

  it('reports a failure', async () => {
    expect(await save({ ok: false, status: 503 })).toBeUndefined();
  });
});

describe('loadLearner', () => {
  const recommend = (...items: [string, string, string][]) => async () => ({ ok: true as const, body: { items: items.map(([id, topicId, reasonCode]) => ({ recommendationId: id, type: 'exercise', id, topicId, reasonCode, reason: { en: '', sv: '' } })) } });
  const mastery = async () => ({ ok: true as const, body: { items: [{ topicId: 'T1', mastery: 0.5 }] } });
  const down = async () => ({ ok: false as const, status: 503 });
  const content = (...open: string[]) => vi.fn(async (ids: readonly string[]) => ({ ok: true as const, status: 200, body: { items: ids.filter((id) => open.includes(id)).map((exerciseId) => ({ exerciseId })) as never } }));

  it('knows the weak topics with a new exercise that content lets the student open, in one call', async () => {
    const read = content('E2', 'E3', 'E4');
    const recommendations = recommend(['E1', 'T1', 'WEAK_TOPIC'], ['E4', 'T4', 'EARLIER_TOPIC'], ['E2', 'T2', 'WEAK_TOPIC'], ['E3', 'T3', 'REVIEW_DUE']);
    expect(await loadLearner({ mastery, recommendations }, read)).toEqual({ mastery: new Map([['T1', 0.5]]), open: ['T4', 'T2'] });
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('gives the mastery without them after one short limit, also when they hang', async () => {
    const hang = () => new Promise<never>(() => {});
    vi.useFakeTimers();
    try {
      for (const [recommendations, read] of [[hang, content()], [recommend(['E1', 'T1', 'WEAK_TOPIC']), hang]] as const) {
        const loaded = loadLearner({ mastery, recommendations }, read);
        await vi.advanceTimersByTimeAsync(1_500);
        expect(await loaded).toEqual({ mastery: new Map([['T1', 0.5]]), open: [] });
      }
    } finally {
      vi.useRealTimers();
    }
  });

  it('gives the mastery after an unexpected answer or an exception of an extra call', async () => {
    const recommendations = recommend(['E1', 'T1', 'WEAK_TOPIC']);
    const broken = [async () => ({ ok: true as const, status: 200, body: {} as never }), async () => Promise.reject(new Error('broken'))];
    for (const read of broken) expect(await loadLearner({ mastery, recommendations }, read)).toMatchObject({ open: [] });
    expect(await loadLearner({ mastery, recommendations: async () => ({ ok: true, body: { items: [null] } as never }) }, content())).toMatchObject({ open: [] });
  });

  it('knows none with recommendations or content down, and fails without mastery', async () => {
    const recommendations = recommend(['E1', 'T1', 'WEAK_TOPIC']);
    expect(await loadLearner({ mastery, recommendations: down }, content('E1'))).toMatchObject({ open: [] });
    expect(await loadLearner({ mastery, recommendations }, async () => ({ ok: false, problem: { status: 503 } }))).toMatchObject({ open: [] });
    expect(await loadLearner({ mastery: down, recommendations }, content('E1'))).toBe('failed');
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
  it('puts weak topics first, of which those with a known new exercise lead, then not started by name, half-learnt and strong ones', () => {
    const c = course(7);
    c.topics[6] = { topicId: 'T6', title: 'Algebra' };
    const topics = courseTopics(c, learner([['T0', 0.9], ['T1', 0.1], ['T3', 0.6], ['T4', 0.3], ['T5', 0.7], ['OTHER', 0]], 'OTHER', 'T4'), 'en');
    expect(topics.map((t) => [t.topicId, t.status])).toEqual([
      ['T4', 'practice'],
      ['T1', 'practice'],
      ['T6', 'new'],
      ['T2', 'new'],
      ['T3', 'practice'],
      ['T5', 'strong'],
      ['T0', 'strong'],
    ]);
  });

  it('starts with the same topic as "Study next": an earlier one leads though another is weaker', () => {
    const topics = courseTopics(course(4), learner([['T0', 0.05], ['T1', 0.1], ['T2', 0.3], ['T3', 0.2]], 'T2', 'T1', 'T3'), 'en');
    expect(topics.map((t) => t.topicId)).toEqual(['T2', 'T1', 'T3', 'T0']);
  });

  it('puts topics without an exercise last, but believes a known open exercise over the catalogue', () => {
    const c = withExercises(false, true, false, undefined);
    const topics = courseTopics(c, learner([['T0', 0.1], ['T1', 0.9], ['T2', 0.2]], 'T2'), 'en');
    expect(topics.map((t) => [t.topicId, t.practice])).toEqual([['T2', true], ['T3', true], ['T1', true], ['T0', false]]);
  });
});

describe('ReadinessCard', () => {
  it('shows the days left and links the topics to their practice', () => {
    const html = render({ learner: learner([['T0', 0.8], ['T2', 0.2]], 'T2') });
    expect(html).toContain(`<span class="qm-number">10</span> ${m.daysLeft(10)}`);
    expect([...html.matchAll(/<a href="([^"]+)">/g)].map((l) => l[1])).toEqual(['T2', 'T1', 'T3', 'T0'].map((t) => `/en/practice/C/${t}`));
    for (const status of Object.values(m.status)) expect(html).toContain(status);
    expect(html).not.toContain('<details');
  });

  it('links a topic without exercises to its first lesson, and still says that it has none', () => {
    const lessonsOf = (courseId: string, topic: string | undefined) => (topic === 'Topic 0' ? ['L1', 'L2'].map((id) => ({ title: id, href: `/${courseId}/${id}` })) : []);
    const html = render({ lessonsOf, catalog: { state: 'ok', data: { locale: 'en', courses: [withExercises(false, true, false)] } }, learner: learner([['T1', 0.9]]) });
    expect([...html.matchAll(/href="([^"]+)"/g)].map((l) => l[1])).toEqual(['/en/practice/C/T1', '/C/L1']);
    expect(html).toContain(`Topic 0 <small>(lesson)</small></a><span>${m.noExercises}</span>`);
  });

  it('does not link a topic without exercises and says so, in both languages', () => {
    for (const locale of LOCALES) {
      const t = readinessMessages(locale);
      const html = render({ locale, catalog: { state: 'ok', data: { locale, courses: [withExercises(false, true, false)] } }, learner: learner([['T1', 0.9], ['T2', 0.2]]) });
      expect([...html.matchAll(/<a href="([^"]+)">/g)].map((l) => l[1])).toEqual([`/${locale}/practice/C/T1`]);
      // A result from an exam still shows; a topic that cannot be started is not called "not started".
      expect(html).toContain(`Topic 2 <small>${dashboardMessages(locale).lesson}</small></span><span>${t.status.practice}. ${t.noExercises}</span>`);
      expect(html).toContain(`Topic 0 <small>${dashboardMessages(locale).lesson}</small></span><span>${t.noExercises}</span>`);
      expect(html).not.toContain(t.status.new);
      expect(html).not.toContain(t.newMeans);
    }
  });

  it('links every topic of a catalogue written before it knew the exercises', () => {
    const html = render();
    expect(html.match(/<a href="\/en\/practice/g)).toHaveLength(4);
    expect(html).not.toContain(m.noExercises);
  });

  it('says to start at the top only when that topic has something new to practise', () => {
    expect(render({ learner: learner([['T2', 0.2]], 'T2') })).toContain(m.startWith);
    expect(render({ learner: learner([['T2', 0.2]]) })).not.toContain(m.startWith);
  });

  it('offers only courses with topics, also to change from a course without any', () => {
    const courses = [{ ...course(0), courseId: 'EMPTY', title: 'Empty' }, course(1)];
    const html = render({ exam: exam({ courseId: 'EMPTY' }), catalog: { state: 'ok', data: { locale: 'en', courses } } });
    expect(html).toContain(m.topicsUnavailable);
    expect(html).toContain(`<summary>${m.changeCourse}</summary>`);
    expect(html.match(/<option/g)).toHaveLength(1);
    expect(html).toContain('<option value="C" selected="">Calculus</option>');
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
      expect(html).toContain(`<a class="qm-button qm-button-secondary" href="/${locale}/planner">${readinessMessages(locale).addExam}</a>`);
    }
  });

  it('in the compact card, shows only a link where there is no exam, an empty line while it loads and nothing when it fails', () => {
    expect(render({ compact: true, exam: 'none' })).toBe(`<p class="qm-ready"><a href="/en/planner">${m.addExam}</a></p>`);
    expect(render({ compact: true, exam: undefined })).toBe('<p class="qm-ready"></p>');
    expect(render({ compact: true, exam: 'failed' })).toBe('');
    expect(render({ compact: true })).toContain(m.daysLeft(10));
  });

  it('keeps the days left with adaptive or the catalogue down', () => {
    for (const over of [{ learner: 'failed' as const }, { catalog: { state: 'error' as const } }]) {
      const html = render(over);
      expect(html).toContain('<span class="qm-number">10</span>');
      expect(html).toContain(m.topicsUnavailable);
      expect(html).not.toContain('<li>');
    }
  });

  it('shows the days left while the topics load', () => {
    const html = render({ learner: undefined });
    expect(html).toContain(m.loading);
    expect(html).toContain('<span class="qm-number">10</span>');
    expect(html).not.toContain(m.topicsUnavailable);
  });

  it('says so with the planner down, and leaves a signed-out visitor to the exam page', () => {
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
