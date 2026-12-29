import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import type { Catalog, Loaded, Outline } from '../lessons/bundles';
import { call, firstOpen, openNext, openReviews, openTopics, progressLine, studyHref, topicsById, type Recommendation } from './api';
import { Progress, ReviewToday, Topics } from './dashboard-view';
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
  it('opens the lesson itself, practice on the topic of an exercise, and the exam list', () => {
    expect(studyHref('sv', { type: 'lesson', id: 'L', courseId: 'C' })).toBe('/sv/courses/C/lessons/L');
    expect(studyHref('en', { type: 'exercise', id: 'E', courseId: 'C', topicId: 'T' })).toBe('/en/practice/C/T');
    expect(studyHref('en', { type: 'exercise', id: 'E', courseId: 'C' })).toBe('/en/practice/C');
    expect(studyHref('en', { type: 'exam', id: 'X', courseId: 'C' })).toBe('/en/exams');
  });

  it('falls back to the course list without a course', () => {
    expect(studyHref('sv', { type: 'lesson', id: 'L' })).toBe('/sv/courses');
    expect(studyHref('en', { type: 'exercise', id: 'E' })).toBe('/en/courses');
  });
});

describe('Topics', () => {
  const m = dashboardMessages('sv');
  const render = (topics?: ReturnType<typeof topicsById>, strong = false) =>
    renderToStaticMarkup(<Topics heading={m.strengths} items={[{ topicId: 'T1', mastery: 0.9 }, { topicId: 'T2', mastery: 0.8 }]} topics={topics} locale="sv" m={m} strong={strong} />);

  it('names topics from any course, and numbers one the catalogue leaves out', () => {
    const course = { courseId: 'A', title: 'A', summary: '', premium: false, chapters: 1, lessons: 1 };
    const topics = topicsById({ courses: [course, { ...course, courseId: 'B', topics: [{ topicId: 'T1', title: 'Gränsvärden' }] }] } as never);
    const html = render(topics);
    expect(html).toContain('aria-label="Gränsvärden"');
    expect(html).toContain('aria-label="Ämne 2"');
    // A weak topic leads to its practice; one without a course, or a strong one, does not.
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain('<a href="/sv/practice/B/T1">Gränsvärden</a>');
    expect(render(topics, true)).not.toContain('<a ');
  });

  it('does not link a topic without an exercise in this language, unless a recommendation names one the student can open', () => {
    const topics = topicsById({ courses: [{ courseId: 'B', title: 'B', premium: false, topics: [{ topicId: 'T1', title: 'Gränsvärden', hasExercises: false }] }] } as never);
    expect(render(topics)).not.toContain('<a ');
    expect(render(topics)).toContain('Gränsvärden');
    expect(renderToStaticMarkup(<Topics heading="x" items={[{ topicId: 'T1', mastery: 0.1 }]} topics={topics} open={['T1']} locale="sv" m={m} />)).toContain('href="/sv/practice/B/T1"');
  });

  it('skips malformed topics', () => {
    const topics = [null, { topicId: 'T1', title: { en: 'x' } }, { topicId: 'T2', title: 'Derivator' }];
    expect(topicsById({ courses: [{ courseId: 'C', topics }, { topics: 'x' }] } as never)).toEqual(new Map([['T2', { title: 'Derivator', courseId: 'C' }]]));
  });

  it('numbers every topic while there is no catalogue', () => {
    expect(render()).toContain('aria-label="Ämne 1"');
  });
});

describe('openReviews', () => {
  const due = (n: number) => Array.from({ length: n }, (_, i) => ({ topicId: `T${i}`, courseId: 'C', exerciseIds: [`E${i}a`, `E${i}b`] }));
  const content = (...open: string[]) =>
    vi.fn(async (ids: readonly string[]) => ({ ok: true as const, status: 200, body: { items: ids.filter((id) => open.includes(id)).map((exerciseId) => ({ exerciseId })) as never } }));

  const shown = async (n: number, read: Parameters<typeof openReviews>[2], signal?: AbortSignal) => {
    const show = vi.fn<Parameters<typeof openReviews>[1]>();
    await openReviews(due(n), show, read, signal);
    return show.mock.calls.map(([found]) => found.map((t) => t.topicId));
  };

  it('skips topics content does not serve, however many come first, shows each find at once and stops at 3', async () => {
    const read = content('E1a', 'E6b', 'E8a', 'E9a', 'E12a');
    expect(await shown(20, read)).toEqual([['T1'], ['T1', 'T6', 'T8']]);
    expect(read).toHaveBeenCalledTimes(2);
    expect(read.mock.calls[0]?.[0]).toHaveLength(10);
  });

  it('ends at one time limit for all calls, and keeps what it has shown', async () => {
    const limit = new AbortController();
    const fetchImpl = vi.fn((_: unknown, init?: RequestInit) =>
      fetchImpl.mock.calls.length === 1
        ? Promise.resolve(new Response('{"items":[{"exerciseId":"E0a"}]}'))
        : new Promise<Response>((_, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
            limit.abort();
          }),
    );
    vi.stubGlobal('fetch', fetchImpl);
    try {
      expect(await shown(20, undefined, limit.signal)).toEqual([['T0']]);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows nothing when nothing is due, none can be opened or content is down', async () => {
    const read = content();
    expect(await shown(0, read)).toEqual([]);
    expect(read).not.toHaveBeenCalled();
    expect(await shown(2, read)).toEqual([[]]);
    expect(await shown(2, async () => ({ ok: false, problem: { status: 503 } }))).toEqual([]);
  });
});

describe('recommendations that open in the language of the student', () => {
  const rec = (type: string, id: string, courseId = 'C') => ({ recommendationId: `R-${id}`, type, id, courseId, ...(type === 'exercise' ? { topicId: 'T' } : {}), reasonCode: 'X', reason: { en: 'x', sv: 'x' } }) as Recommendation;
  const course = (...lessonIds: string[]): Loaded<Outline> => ({ state: 'ok', data: { courseId: 'C', title: 'C', chapters: [{ chapterId: 'K', title: 'K', lessons: lessonIds.map((lessonId) => ({ lessonId, title: lessonId, premium: false })) }] } });
  const gone: Loaded<Outline> = { state: 'error', missing: true };
  const failed: Loaded<Outline> = { state: 'error' };
  /** Content with these exercises (null: down) and these outlines by course. */
  const content = (exercises: string[] | null, outlines: Record<string, Loaded<Outline>> = {}) => ({
    exercises: vi.fn(async (ids: readonly string[]) =>
      exercises ? { ok: true as const, status: 200, body: { items: ids.filter((id) => exercises.includes(id)).map((exerciseId) => ({ exerciseId })) } } : { ok: false as const, problem: { status: 503 } },
    ),
    outline: vi.fn(async (_locale: string, courseId: string) => outlines[courseId] ?? gone),
  });
  const catalogOf = (hasExercises?: boolean, courseId = 'C') =>
    Promise.resolve({ state: 'ok', data: { locale: 'en', courses: [{ courseId, title: 'C', premium: false, topics: [{ topicId: 'T', title: 'T', ...(hasExercises === undefined ? {} : { hasExercises }) }] }] } } as Loaded<Catalog>);
  const none = catalogOf(false);
  const first = async (items: Recommendation[], read: ReturnType<typeof content>, catalog = none) => (await firstOpen(items, 'en', catalog, undefined, read))?.id;

  it('passes offline lessons and exercises, and a course with no outline', async () => {
    const read = content(['E2'], { C: course('L2') });
    expect(await first([rec('lesson', 'L1'), rec('exercise', 'E1'), rec('lesson', 'L3', 'GONE'), rec('lesson', 'L2'), rec('exercise', 'E2')], read)).toBe('L2');
    expect(await first([rec('exercise', 'E1'), rec('exercise', 'E2')], read)).toBe('E2');
    expect(await first([rec('exercise', 'E1'), rec('lesson', 'L1')], read)).toBeUndefined();
    expect(await first([rec('lesson', 'L1')], content([], { C: course() }))).toBeUndefined();
  });

  it.each<[string, Promise<Loaded<Catalog>>, boolean]>([
    ['has another exercise in the topic', catalogOf(true), true],
    ['is older than hasExercises', catalogOf(), true],
    ['has no topics', Promise.resolve({ state: 'ok', data: { locale: 'en', courses: [{ courseId: 'C', title: 'C', premium: false }] } }), true],
    ['failed', Promise.resolve({ state: 'error' }), true],
    ['has no exercise in the topic', catalogOf(false), false],
    ['does not list the course', catalogOf(true, 'D'), false],
  ])('an exercise that content does not serve, when the catalogue %s', async (_, catalog, opens) => {
    expect(await first([rec('exercise', 'E1')], content([]), catalog)).toBe(opens ? 'E1' : undefined);
  });

  describe('an earlier topic that a weaker one builds on', () => {
    const algebra = { ...rec('exercise', 'A'), topicId: 'ALGEBRA', reasonCode: 'EARLIER_TOPIC' };
    const integrals = { ...rec('exercise', 'I'), topicId: 'INTEGRALS', reasonCode: 'WEAK_TOPIC' };
    const free = Promise.resolve({ state: 'ok', data: { locale: 'en', courses: [{ courseId: 'C', title: 'C', premium: false, topics: ['ALGEBRA', 'INTEGRALS'].map((topicId) => ({ topicId, title: topicId, hasExercises: true })) }] } } as Loaded<Catalog>);

    it('leads when its new exercise opens, and is the only one that content is asked about', async () => {
      const read = content(['A', 'I']);
      expect(await first([algebra, integrals], read, free)).toBe('A');
      expect(read.exercises.mock.calls.map(([ids]) => ids)).toEqual([['A']]);
    });

    it('asks content about an exercise that comes with its lesson first, as about an earlier topic', async () => {
      const lesson = { ...rec('exercise', 'L'), topicId: 'ALGEBRA', reasonCode: 'LESSON_FIRST' };
      const read = content(['I']);
      expect(await first([lesson, integrals], read, free)).toBe('I');
      expect(read.exercises.mock.calls.map(([ids]) => ids)).toEqual([['L']]);
    });

    it('gives way when content does not serve its new exercise, though the topic has a free one', async () => {
      const read = content(['I']);
      expect(await first([algebra, integrals], read, free)).toBe('I');
      expect((await openNext(algebra, 'en', free, Promise.resolve({ ok: true, body: { items: [algebra, integrals] } }), read))?.id).toBe('I');
      expect(await first([algebra], read, free)).toBeUndefined();
    });

    it('shares one request with the topics without a free exercise', async () => {
      const read = content(['E1']);
      const mixed = free.then((c) => (c.state === 'ok' ? { ...c, data: { ...c.data, courses: c.data.courses.map((k) => ({ ...k, topics: [...(k.topics ?? []), { topicId: 'T', title: 'T', hasExercises: false }] })) } } : c));
      expect(await first([algebra, rec('exercise', 'E1'), integrals], read, mixed)).toBe('E1');
      expect(read.exercises.mock.calls.map(([ids]) => ids)).toEqual([['A', 'E1']]);
    });

    it('leads when content is down or too slow', async () => {
      expect(await first([algebra, integrals], content(null), free)).toBe('A');
      const slow = { ...content([]), exercises: (_: readonly string[], signal: AbortSignal) => new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))).catch(() => ({ ok: false as const, problem: { status: 0 } })) };
      expect((await firstOpen([algebra, integrals], 'en', free, AbortSignal.timeout(10), slow))?.id).toBe('A');
    });

    it('makes no request for other reasons', async () => {
      const read = content([]);
      expect(await first([integrals, { ...algebra, reasonCode: 'WEAK_TOPIC' }, { ...algebra, reasonCode: 'REVIEW_DUE' }], read, free)).toBe('I');
      expect(read.exercises).not.toHaveBeenCalled();
    });
  });

  it('drops an exercise of a course that the catalogue does not list, also when content is down', async () => {
    const down = content(null);
    expect(await first([rec('exercise', 'E1')], down, catalogOf(true, 'D'))).toBeUndefined();
    expect(down.exercises).not.toHaveBeenCalled();
  });

  it('names the topics where a recommended exercise opens', async () => {
    const list = Promise.resolve({ ok: true as const, body: { items: [rec('lesson', 'L1'), rec('exercise', 'E1')] } });
    expect(await openTopics(list, content(['E1']).exercises)).toEqual(['T']);
    expect(await openTopics(list, content([]).exercises)).toEqual([]);
    expect(await openTopics(list, content(null).exercises)).toEqual([]);
    expect(await openTopics(Promise.resolve({ ok: false, status: 0 }))).toEqual([]);
  });

  it('asks for each outline and for the exercises only once', async () => {
    const read = content([], { C: course() });
    await first([rec('lesson', 'L1'), rec('lesson', 'L2'), rec('exercise', 'E1'), rec('exercise', 'E2')], read);
    expect(read.outline).toHaveBeenCalledTimes(1);
    expect(read.exercises.mock.calls.map(([ids]) => ids)).toEqual([['E1', 'E2']]);
  });

  it('keeps an exam, and an item whose check fails', async () => {
    const down = content(null, { C: failed });
    expect(await first([rec('exam', 'X')], down)).toBe('X');
    expect(down.exercises).not.toHaveBeenCalled();
    expect(await first([rec('exercise', 'E1')], down)).toBe('E1');
    expect(await first([rec('lesson', 'L1')], down)).toBe('L1');
  });

  it('keeps an item when content does not answer in time', async () => {
    const hang = (_: unknown, init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new Error('aborted'))));
    vi.stubGlobal('fetch', hang);
    try {
      for (const item of [rec('lesson', 'L1'), rec('exercise', 'E1')]) expect(await firstOpen([item], 'en', none, AbortSignal.timeout(10))).toBe(item);
      expect((await firstOpen([rec('exercise', 'E1')], 'en', new Promise(() => {}), AbortSignal.timeout(10), content([])))?.id).toBe('E1');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('takes another recommendation when the top one does not open, and waits for the list only then', async () => {
    const read = content(['E2'], { C: course('L1') });
    const list = Promise.resolve({ ok: true as const, body: { items: [rec('exercise', 'E1'), rec('exercise', 'E2')] } });
    expect((await openNext(rec('lesson', 'L1'), 'en', none, new Promise(() => {}), read))?.id).toBe('L1');
    expect((await openNext(rec('exercise', 'E1'), 'en', none, list, read))?.id).toBe('E2');
    expect(await openNext(rec('exercise', 'E1'), 'en', none, list, content([]))).toBeNull();
    expect(await openNext(rec('exercise', 'E1'), 'en', none, Promise.resolve({ ok: false, status: 0 }), read)).toBeNull();
  });
});

describe('ReviewToday', () => {
  it('links each due topic to its practice in both languages, and shows nothing when none is due', () => {
    const topics = new Map([['T1', { title: 'Limits', courseId: 'A' }]]);
    for (const locale of LOCALES) {
      const m = dashboardMessages(locale);
      const render = (items: { topicId: string; courseId: string; exerciseIds: string[] }[]) => renderToStaticMarkup(<ReviewToday owner="U" items={items} topics={topics} locale={locale} m={m} />);
      const html = render([{ topicId: 'T1', courseId: 'C', exerciseIds: ['E1'] }, { topicId: 'T2', courseId: 'C', exerciseIds: ['E2'] }]);
      expect(html).toContain(m.reviewHeading);
      expect(html).toContain(`href="/${locale}/practice/review">${m.startReview}</a>`);
      expect(html).toContain(`<a href="/${locale}/practice/C/T1">Limits</a>`);
      expect(html).toContain(`<a href="/${locale}/practice/C/T2">${m.topic(2)}</a>`);
      expect(render([])).toBe('');
    }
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
