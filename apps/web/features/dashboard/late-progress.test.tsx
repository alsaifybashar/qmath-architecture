// @vitest-environment happy-dom
import { act, useRef } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LessonPath } from '../../components/path/lesson-path';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { catalogPath, isCatalog } from '../lessons/bundles';
import { useBundle } from '../lessons/use-bundle';
import { useLearning } from './learning';
import { useHeld } from './use-held';

const catalog = (hasExercises: boolean) => ({ locale: 'en', courses: [{ courseId: 'C', title: 'C', premium: false, topics: [{ topicId: 'T', title: 'Limits', hasExercises }] }] });
const outline = (...ids: string[]) => ({ courseId: 'C', title: 'C', chapters: [{ chapterId: 'K', title: 'K', lessons: ids.map((lessonId) => ({ lessonId, title: `Title ${lessonId}` })) }] });

/** An answer after `ms`, or one that never comes. A path without one is a 404. */
type Answer = { body?: unknown; ms?: number; hangs?: true };

/** What the page does with the path: it follows what comes, but not under the pointer or the focus. */
function Path() {
  const area = useRef<HTMLDivElement>(null);
  const path = useHeld(useLearning(useBundle(catalogPath('en'), isCatalog), 'en'), area)?.path;
  return (
    <div className="area" ref={area}>
      {typeof path === 'object' ? <LessonPath {...path} locale="en" /> : path}
    </div>
  );
}

describe('the path of useLearning', () => {
  let root: Root;
  let answers: Record<string, Answer>;
  let asked: string[];
  const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
  const page = (settled: boolean) => <ModuleStatusContext value={{ statuses: parseClientConfig({}), settled }}><Path /></ModuleStatusContext>;
  /** `config`: when client.json answers. */
  const show = async (given: Record<string, Answer>, config = 0) => {
    answers = { 'catalog.json': { body: catalog(false) }, '/content/v1/progress': { body: { items: [] } }, '/progress/courses/C': { body: { lessons: [] } }, ...given };
    await act(async () => root.render(page(config === 0)));
    if (config === 0) return;
    await after(config);
    await act(async () => root.render(page(true)));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    // happy-dom and Node time a signal with their own clocks.
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const limit = new AbortController();
      setTimeout(() => limit.abort(), ms);
      return limit.signal;
    });
    asked = [];
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
      asked.push(url);
      const [, a] = Object.entries(answers).find(([path]) => url.split('?')[0]?.endsWith(path)) ?? [];
      return new Promise<Response>((resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
        if (a?.hangs) return;
        const answer = () => resolve(a ? (a.body === undefined ? new Response(null, { status: 204 }) : Response.json(a.body)) : new Response(null, { status: 404 }));
        if (a?.ms) setTimeout(answer, a.ms);
        else answer();
      });
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('the path when the progress', () => {
    const lessons = () => [...document.querySelectorAll('.qm-path ol a')].map((a) => a.textContent?.trim());
    const base = { 'outline.json': { body: outline('L1', 'L2') } };

    it('never answers: shows the lessons unmarked within 3 s', async () => {
      await show({ ...base, '/progress/courses/C': { hangs: true } });
      await after(3_000);
      expect(lessons()).toEqual(['Title L1', 'Title L2']);
    });

    it('never answers, with several courses: leaves the choice within 3 s', async () => {
      const courses = ['C', 'D'].map((courseId) => ({ courseId, title: courseId }));
      await show({ ...base, 'catalog.json': { body: { locale: 'en', courses } }, '/content/v1/progress': { hangs: true } });
      await after(3_000);
      expect(document.querySelector('.area')?.textContent).toBe('choose');
    });

    it('comes late: marks the lessons then', async () => {
      await show({ ...base, '/progress/courses/C': { body: { lessons: [{ lessonId: 'L1', status: 'completed' }] }, ms: 4_000 } });
      await after(3_000);
      expect(document.querySelector('[aria-current=step]')).toBeNull();
      await after(1_500);
      expect(lessons()).toEqual(['Title L1, done', 'Start Title L2']);
    });

    const late = { ...base, '/progress/courses/C': { body: { lessons: [{ lessonId: 'L1', status: 'completed' }] }, ms: 4_000 } };

    it('comes late: does not swap a lesson that has the focus', async () => {
      await show(late);
      await after(3_000);
      const link = document.querySelector<HTMLAnchorElement>('.qm-path ol a');
      link?.focus();
      await after(3_000);
      expect(document.activeElement).toBe(link);
      expect(lessons()).toEqual(['Title L1', 'Title L2']);
      await act(async () => link?.blur());
      await after(0);
      expect(lessons()).toEqual(['Title L1, done', 'Start Title L2']);
    });

    it('comes late: does not swap the path under the pointer', async () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: () => {}, removeEventListener: () => {} }));
      await show(late);
      await after(3_000);
      const area = document.querySelector('.area');
      const over = vi.spyOn(area as Element, 'matches').mockReturnValue(true);
      await after(3_000);
      expect(lessons()).toEqual(['Title L1', 'Title L2']);
      over.mockReturnValue(false);
      await act(async () => area?.dispatchEvent(new Event('pointerout', { bubbles: true })));
      await after(0);
      expect(lessons()).toEqual(['Title L1, done', 'Start Title L2']);
    });

    it('comes late: is shown on a touch screen, where a tap leaves :hover behind', async () => {
      vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }));
      await show(late);
      await after(3_000);
      vi.spyOn(document.querySelector('.area') as Element, 'matches').mockReturnValue(true);
      await after(3_000);
      expect(lessons()).toEqual(['Title L1, done', 'Start Title L2']);
    });

    it('comes late: asks for each file and the progress once', async () => {
      await show(late);
      await after(5_000);
      for (const path of ['outline.json', '/progress/courses/C']) expect(asked.filter((url) => url.endsWith(path))).toHaveLength(1);
    });

    it('comes after the page is left: changes nothing', async () => {
      const told = vi.fn();
      const Probe = ({ data }: { data: object }) => {
        told(useLearning(data as never, 'en'));
        return null;
      };
      answers = { ...late };
      const data = { state: 'ok', data: catalog(false) };
      await act(async () => root.render(<Probe data={data} />));
      await after(1_000);
      const other = { state: 'ok', data: { ...catalog(false), courses: [] } };
      await act(async () => root.render(<Probe data={other} />));
      await after(6_000);
      expect(told).toHaveBeenLastCalledWith({ path: 'choose', step: { kind: 'noCourses' } });
    });

    it('is there, but the check of a premium lesson hangs: shows the lessons within 3 s', async () => {
      const premium = outline('L1');
      Object.assign(premium.chapters[0]?.lessons[0] ?? {}, { premium: true, bundlePath: '/content/v1/premium/L1.json' });
      await show({ ...base, 'outline.json': { body: premium }, 'L1.json': { hangs: true } });
      await after(3_000);
      expect(lessons()).toHaveLength(1);
    });

    it('and the config never answer: shows the lessons within 4 s', async () => {
      answers = { 'catalog.json': { body: catalog(false) }, ...base, '/progress/courses/C': { hangs: true } };
      await act(async () => root.render(page(false)));
      await after(1_000);
      await after(3_000);
      expect(lessons()).toEqual(['Title L1', 'Title L2']);
    });

    it('waits for the config, so that maintenance does not load it twice', async () => {
      answers = { 'catalog.json': { body: catalog(false) }, ...base, '/progress/courses/C': { body: { lessons: [] } } };
      await act(async () => root.render(page(false)));
      await after(900);
      expect(lessons()).toEqual([]);
      await act(async () => root.render(page(true)));
      await after(0);
      expect(lessons()).toHaveLength(2);
    });
  });
});
