import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Loaded } from '../lessons/bundles';
import type { Counts } from '../lessons/progress';
import { dashboardMessages } from './messages';
import { loadLearning, type Step } from './learning';
import { StepView } from './next-step';

const lesson = (lessonId: string, premium = false) => ({ lessonId, title: `Lesson ${lessonId}`, premium, bundlePath: `/content/v1/premium/${lessonId}.json` });
const outline = (...chapters: ReturnType<typeof lesson>[][]) => ({ courseId: 'A', title: 'A', chapters: chapters.map((lessons, i) => ({ chapterId: `ch${i}`, title: '', lessons })) });
const courses = (...ids: string[]) => ids.map((courseId) => ({ courseId, title: courseId }));

interface Setup {
  counts?: Record<string, Counts> | null;
  done?: string[] | null;
  outline?: object | null;
  lesson?: Loaded<unknown>['state'];
}
const find = async (ids: string[], { counts = {}, done = [], outline: o = outline([lesson('1'), lesson('2')], [lesson('3')]), lesson: opened = 'ok' }: Setup = {}) => {
  const bundle = vi.fn(async (path: string) => (path.endsWith('outline.json') ? (o ? { state: 'ok', data: o } : { state: 'error' }) : { state: opened, data: {} }));
  const { step } = await loadLearning('en', courses(...ids), {
    counts: async () => (counts ? new Map(Object.entries(counts)) : undefined),
    done: async () => (done ? new Set(done) : undefined),
    bundle: bundle as never,
  });
  return step;
};
const lessonStep = (courseId: string, id: string): Step => ({ kind: 'lesson', courseId, lessonId: id, title: `Lesson ${id}` });

describe('the step of loadLearning', () => {
  it('starts the only course at its first lesson', async () => {
    expect(await find(['A'])).toEqual(lessonStep('A', '1'));
  });

  it('does not read the counts for the only course', async () => {
    expect(await find(['A'], { counts: null, done: ['1'] })).toEqual(lessonStep('A', '2'));
  });

  it('goes to the first unfinished lesson in course order, across chapters and gaps', async () => {
    expect(await find(['A'], { done: ['1', '3'] })).toEqual(lessonStep('A', '2'));
    expect(await find(['A'], { done: ['1', '2'] })).toEqual(lessonStep('A', '3'));
  });

  it('continues the started one of several courses, and passes a finished one', async () => {
    expect(await find(['A', 'B'], { counts: { B: { done: 1, total: 3 } }, done: ['1'] })).toEqual(lessonStep('B', '2'));
    expect(await find(['A', 'B'], { counts: { A: { done: 3, total: 3 }, B: { done: 0, total: 3 } } })).toEqual(lessonStep('B', '1'));
  });

  it('prefers the last used course, which the API lists first, and ignores an unpublished one', async () => {
    expect(await find(['A', 'B'], { counts: { gone: { done: 1, total: 3 }, B: { done: 1, total: 3 }, A: { done: 1, total: 3 } } })).toEqual(lessonStep('B', '1'));
  });

  it('sends the student to the course list when none of several is started, or only finished ones are', async () => {
    expect(await find(['A', 'B'])).toEqual({ kind: 'courses' });
    expect(await find(['A', 'B'], { counts: { A: { done: 3, total: 3 } }, done: ['1', '2', '3'] })).toEqual({ kind: 'courses' });
  });

  it.each([
    ['the counts', { counts: null }],
    ['the outline', { outline: null }],
    ['the done lessons', { done: null }],
  ])('sends the student to the course list when %s fail to load', async (_, setup) => {
    expect(await find(['A', 'B'], { counts: { A: { done: 1, total: 3 } }, ...setup })).toEqual({ kind: 'courses' });
  });

  it('says so when every lesson is done, but not for a course that has no lessons yet', async () => {
    expect(await find(['A', 'B'], { counts: { A: { done: 3, total: 3 }, B: { done: 2, total: 2 } }, done: ['1', '2', '3'] })).toEqual({ kind: 'allDone' });
    expect(await find(['A'], { done: ['1', '2', '3'] })).toEqual({ kind: 'allDone' });
    expect(await find(['A'], { outline: outline([]) })).toEqual({ kind: 'courses' });
  });

  it('offers a premium lesson only to a student who can open it', async () => {
    const premium = outline([lesson('1', true)]);
    expect(await find(['A'], { outline: premium })).toEqual(lessonStep('A', '1'));
    expect(await find(['A'], { outline: premium, lesson: 'premium' })).toEqual({ kind: 'courses' });
    expect(await find(['A'], { outline: premium, lesson: 'error' })).toEqual({ kind: 'courses' });
  });

  it('passes locked premium lessons to a later free one', async () => {
    expect(await find(['A'], { outline: outline([lesson('1', true), lesson('2', true)], [lesson('3')]), lesson: 'premium' })).toEqual(lessonStep('A', '3'));
  });

  it('knows when no course is published', async () => {
    expect(await find([])).toEqual({ kind: 'noCourses' });
  });
});

describe('StepView', () => {
  const html = (step: Step) => renderToStaticMarkup(<StepView step={step} locale="sv" m={dashboardMessages('sv')} />);

  it('links each step, and has no link without a course', () => {
    expect(html(lessonStep('A', '1'))).toContain('href="/sv/courses/A/lessons/1"');
    expect(html({ kind: 'courses' })).toContain('href="/sv/courses"');
    expect(html({ kind: 'allDone' })).toContain('href="/sv/exams"');
    expect(html({ kind: 'noCourses' })).not.toContain('<a');
  });
});

it('has a secondary button only when asked for one', () => {
  const html = (secondary?: boolean) => renderToStaticMarkup(<StepView step={{ kind: 'courses' }} locale="en" m={dashboardMessages('en')} secondary={secondary} />);
  expect(html()).toContain('class="qm-button"');
  expect(html(true)).toContain('class="qm-button qm-button-secondary"');
});
