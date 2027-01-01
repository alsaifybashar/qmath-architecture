// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LessonPath } from '../../components/path/lesson-path';
import { pathMessages } from '../../components/path/messages';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { LOCALES } from '../../i18n/config';
import type { Counts } from '../lessons/progress';
import { loadLearning } from './learning';

const lesson = (lessonId: string, premium = false) => ({ lessonId, title: `Lesson ${lessonId}`, premium, bundlePath: `/content/v1/premium/${lessonId}.json` });
const outline = (courseId = 'A', ...chapters: ReturnType<typeof lesson>[][]) =>
  ({ courseId, title: `Course ${courseId}`, chapters: chapters.map((lessons, i) => ({ chapterId: `${i}`, title: `Chapter ${i + 1}`, lessons })) }) as never;
const three = [[lesson('1'), lesson('2')], [lesson('3'), lesson('4'), lesson('5')], [lesson('6')]];

describe('the path of loadLearning', () => {
  interface Setup {
    counts?: Record<string, Counts> | null;
    done?: string[] | null;
    chapters?: ReturnType<typeof lesson>[][] | null;
    opened?: 'ok' | 'premium' | 'error';
  }
  const load = async (ids: string[], { counts = {}, done = [], chapters = three, opened = 'ok' }: Setup = {}) => {
    const { path } = await loadLearning('en', ids.map((courseId) => ({ courseId, title: courseId })), {
      counts: async () => (counts ? new Map(Object.entries(counts)) : undefined),
      done: async () => (done ? new Set(done) : undefined),
      bundle: (async (url: string) => {
        const id = /courses\/(\w+)\/outline/.exec(url)?.[1];
        return id === undefined ? { state: opened, data: {} } : chapters ? { state: 'ok', data: outline(id, ...chapters) } : { state: 'error' };
      }) as never,
    });
    return typeof path === 'object' ? [path.outline.courseId, path.current, path.done !== undefined] : path;
  };

  it('is the only course from its first lesson that is not done', async () => {
    expect(await load(['A'], { counts: null })).toEqual(['A', '1', true]);
    expect(await load(['A'], { done: ['1', '3'] })).toEqual(['A', '2', true]);
  });

  it('is the started course used last, and passes a finished one', async () => {
    const [half, all] = [{ done: 1, total: 6 }, { done: 6, total: 6 }];
    expect(await load(['A', 'B'], { counts: { gone: half, B: half, A: half } })).toEqual(['B', '1', true]);
    expect(await load(['A', 'B'], { counts: { B: all, A: half } })).toEqual(['A', '1', true]);
  });

  it('keeps the finished course when there is no other', async () => {
    expect(await load(['A', 'B'], { counts: { B: { done: 6, total: 6 } }, done: ['1', '2', '3', '4', '5', '6'] })).toEqual(['B', undefined, true]);
  });

  it('lets the student choose when none of several is started, or there is no lesson', async () => {
    expect(await load(['A', 'B'])).toBe('choose');
    expect(await load(['A'], { chapters: [[]] })).toBe('choose');
    expect(await load([], { counts: null })).toBe('choose');
  });

  it('shows the lessons without the progress, but fails without the course', async () => {
    expect(await load(['A'], { done: null })).toEqual(['A', undefined, false]);
    expect(await load(['A', 'B'], { counts: null })).toBe('choose');
    expect(await load(['A'], { chapters: null })).toBe('failed');
  });

  it('never starts at a premium lesson that the student cannot open', async () => {
    const chapters = [[lesson('1', true), lesson('2')]];
    expect(await load(['A'], { chapters })).toEqual(['A', '1', true]);
    expect(await load(['A'], { chapters, opened: 'premium' })).toEqual(['A', '2', true]);
    expect(await load(['A'], { chapters, opened: 'error' })).toEqual(['A', undefined, true]);
  });
});

describe('LessonPath', () => {
  const draw = (props: { done?: string[]; current?: string; chapters?: typeof three; billing?: boolean; title?: string }, locale: (typeof LOCALES)[number] = 'en') => {
    const doc = document.createElement('div');
    const statuses = parseClientConfig({ modules: { billing: { enabled: props.billing ?? false } } });
    doc.innerHTML = renderToStaticMarkup(<ModuleStatusContext value={{ statuses, settled: true }}><LessonPath outline={Object.assign(outline('A', ...(props.chapters ?? three)), props.title && { title: props.title })} done={props.done && new Set(props.done)} current={props.current} locale={locale} /></ModuleStatusContext>);
    const names = [...doc.querySelectorAll('ol a')].map((a) => a.textContent?.trim());
    return { doc, names };
  };

  it.each(LOCALES)('is an ordered list of links that says the state of each lesson in words (%s)', (locale) => {
    const m = pathMessages(locale);
    const { doc, names } = draw({ done: ['1'], current: '2' }, locale);
    expect(names).toEqual([`Lesson 1, ${m.done}`, 'Lesson 2']);
    expect([...doc.querySelectorAll('ol a')].map((a) => a.getAttribute('href'))).toEqual(['1', '2'].map((id) => `/${locale}/courses/A/lessons/${id}`));
    expect(doc.querySelectorAll('[aria-current=step]')).toHaveLength(1);
    expect(doc.querySelector('.qm-path-end a')?.getAttribute('href')).toBe(`/${locale}/courses/A`);
    expect(doc.textContent).toContain(m.chapter(1, 3));
  });

  it('has only the name of the next chapter', () => {
    const { doc } = draw({ done: ['1'], current: '2' });
    expect(doc.querySelector('h3')?.textContent).toBe('Next chapter: Chapter 2');
    expect(doc.textContent).not.toMatch(/Lesson [3-6]/);
    expect(draw({ done: ['1', '2', '3', '4', '5'], current: '6' }).doc.querySelector('h3')).toBeNull();
  });

  it.each([
    ['in order', ['1', '2', '3'], '4', ['Lesson 3, done', 'Lesson 4', 'Lesson 5, not done yet']],
    ['out of order', ['1', '2', '5'], '3', ['Lesson 2, done', 'Lesson 3', 'Lesson 4, not done yet', 'Lesson 5, done']],
    ['with one passed over', ['1', '3'], '4', ['Lesson 3, done', 'Lesson 4', 'Lesson 5, not done yet']],
    ['from the first lesson', ['2', '3'], '1', ['Lesson 1', 'Lesson 2, done', 'Lesson 3, done', 'Lesson 4, not done yet']],
    ['not known', undefined, undefined, ['Lesson 1', 'Lesson 2', 'Lesson 3', 'Lesson 4']],
  ])('has the last done lesson, the current one and the next three, done %s', (_, done, current, names) => {
    const { doc, names: shown } = draw({ ...(done && { done }), ...(current && { current }), chapters: [['1', '2', '3', '4', '5'].map((id) => lesson(id))] });
    expect(shown).toEqual(names);
    expect(doc.querySelector('ol + .qm-path-end a')?.textContent).toBe('All lessons');
  });

  it('says nothing that the card says: the course, the only chapter, and its title when it is the same', () => {
    const own = draw({ done: ['1'], current: '2', chapters: [[lesson('1'), lesson('2')]] }).doc;
    expect(own.querySelector('.qm-path-head')?.textContent).toBe('Chapter 1');
    expect(own.querySelector('h2')?.className).toBe('');
    const same = draw({ done: ['1'], current: '2', title: 'Chapter 1' }).doc;
    expect(same.querySelector('h2')?.className).toBe('qm-path-sr');
    expect(same.querySelector('ol')?.getAttribute('aria-labelledby')).toBe(same.querySelector('h2')?.id);
  });

  describe('the mark of a lesson', () => {
    const chapters = [[lesson('1'), lesson('2', true), lesson('3'), lesson('4'), lesson('5', true)]];
    const marks = (props: Parameters<typeof draw>[0]) =>
      Object.fromEntries([...draw({ chapters, billing: true, ...props }).doc.querySelectorAll('li')].map((li) => [/\d/.exec(li.textContent ?? '')?.[0], li.querySelector('path')?.getAttribute('d')]));
    const badges = (props: Parameters<typeof draw>[0]) => draw({ chapters, billing: true, ...props }).doc.querySelectorAll('.qm-badge').length;

    it('differs between done, current, to come, and closed after one that was passed over', () => {
      const shown = marks({ done: ['1'], current: '3' });
      expect(Object.keys(shown)).toEqual(['1', '3', '4', '5']);
      expect(shown['4']).toBeUndefined();
      expect(new Set(Object.values(shown)).size).toBe(4);
      expect(marks({ done: ['1'], current: '3', billing: false })['5']).toBeUndefined();
    });

    it('is the lock when no lesson can be opened', () => {
      expect(marks({ done: ['1'] })['2']).toBe(marks({ done: ['1'], current: '3' })['5']);
      expect(marks({ done: ['1'], chapters: [[lesson('1'), lesson('5', true)]] })['5']).toBeDefined();
    });

    it('is the open circle, with the word, when the progress failed or nothing says that the lesson is closed', () => {
      expect(marks({})).toEqual({ 1: undefined, 2: undefined, 3: undefined, 4: undefined });
      expect(badges({})).toBe(1);
      expect(marks({ done: ['1', '2'], current: '3' })['5']).toBeUndefined();
      expect(badges({ done: ['1', '2'], current: '3' })).toBe(2);
    });
  });

  it('is on the chapter of the current lesson, or on the last one when all are done', () => {
    expect(draw({ done: ['1', '2'], current: '3' }).doc.querySelector('h2')?.textContent).toBe('Chapter 2');
    expect(draw({ done: ['1', '2', '3', '4', '5', '6'] }).names).toEqual(['Lesson 6, done']);
  });

  it('stays on the first chapter with a lesson left when none can be opened, and says what to do', () => {
    const { doc, names } = draw({ done: ['1', '2', '3'] });
    expect(doc.querySelector('h2')?.textContent).toBe('Chapter 2');
    expect(names[0]).toBe('Lesson 3, done');
    expect(doc.textContent).toContain(pathMessages('en').blocked);
    expect([...doc.querySelectorAll('.qm-path-note a')].map((a) => a.getAttribute('href'))).toEqual(['/en/practice/A', '/en/courses']);
    expect(draw({ done: ['1', '2', '3', '4', '5', '6'] }).doc.textContent).not.toContain(pathMessages('en').blocked);
  });

  it('marks a premium lesson only while billing is on', () => {
    const chapters = [[lesson('1', true), lesson('2')]];
    expect(draw({ chapters, billing: true }).doc.querySelectorAll('.qm-badge')).toHaveLength(1);
    expect(draw({ chapters, billing: false }).doc.querySelector('.qm-badge')).toBeNull();
  });

  it('keeps its list role without markers', () => {
    expect(draw({}).doc.querySelectorAll('ol[role=list]')).toHaveLength(1);
  });

  it('marks nothing as done or not done while the progress is unknown', () => {
    const { doc, names } = draw({});
    expect(names).toEqual(['Lesson 1', 'Lesson 2']);
    expect(doc.textContent).toContain(pathMessages('en').progressDown);
  });
});
