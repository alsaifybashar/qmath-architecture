// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { FocusDock } from '../island/focus/dock';
import { activeMessages } from './courses/messages';
import { DashboardView } from './dashboard-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));
const createScene = vi.hoisted(() => vi.fn(() => ({ show: vi.fn(), choose: vi.fn(), turn: vi.fn(), zoom: vi.fn(), pause: vi.fn(), dispose: vi.fn() })));
vi.mock('../island/scene', () => ({ createScene }));

const lessons = (courseId: string) => ['1', '2'].map((n) => ({ lessonId: `${courseId}${n}`, title: `Lesson ${courseId}${n}` }));
const outline = (courseId: string) => () => Response.json({ courseId, title: courseId, chapters: [{ chapterId: 'K', title: 'K', lessons: lessons(courseId) }] });
const started = (courseId: string) => () => Response.json({ items: [{ courseId, lessonsCompleted: 0, lessonsTotal: 2 }] });

describe('DashboardView', () => {
  let root: Root;
  let answers: Record<string, () => Response | Promise<Response>>;
  let calls: string[];
  const text = () => document.body.textContent ?? '';
  const settle = async () => {
    for (let i = 0; i < 8; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
  };
  const show = async (modules: object = {}) => {
    const statuses = parseClientConfig({ modules });
    await act(async () =>
      root.render(
        <ModuleStatusContext value={{ statuses, settled: true }}>
          <DashboardView locale="en" owner="U" />
          <FocusDock locale="en" />
        </ModuleStatusContext>,
      ),
    );
    await settle();
  };
  const courses = () => [...document.querySelectorAll('.qm-active-main h2')].map((h) => h.textContent);

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    calls = [];
    createScene.mockClear();
    vi.stubGlobal('requestIdleCallback', (act: () => void) => setTimeout(act));
    answers = {
      'catalog.json': () => Response.json({ courses: ['A', 'B'].map((courseId) => ({ courseId, title: `Course ${courseId}`, topics: [] })) }),
      '/courses/A/outline.json': outline('A'),
      '/courses/B/outline.json': outline('B'),
      '/progress/courses/A': () => Response.json({ lessons: [] }),
      '/progress/courses/B': () => Response.json({ lessons: [] }),
      '/content/v1/progress': started('A'),
      '/gamification/v1/island': () => Response.json({ weekStart: '2026-12-28', biome: 'tropical', xp: 45, xpPerLevel: 40, level: 2, topics: [], today: { date: '2027-01-01', xp: 12, focusMin: 0 }, dailyGoal: 40 }),
    };
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url);
      const found = Object.entries(answers).find(([path]) => url.split('?')[0]?.endsWith(path))?.[1];
      return found ? found() : new Response(null, { status: 404 });
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    vi.useRealTimers();
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('has the island, the courses and the insights, in this order, with one filled button', async () => {
    await show();
    expect([...(document.querySelector('.qm-dash')?.children ?? [])].map((part) => part.className)).toEqual(['qm-dash-top', 'qm-dash-courses', 'qm-ins-page qm-analytics']);
    expect(document.querySelectorAll('a.qm-button:not(.qm-button-secondary)')).toHaveLength(1);
  });

  it('has the courses with every module down, and no island', async () => {
    const down = () => new Response(null, { status: 503 });
    answers = { ...Object.fromEntries(['catalog.json', '/courses/A/outline.json'].map((k) => [k, answers[k] ?? down])), '/content/v1/progress': started('A'), '/progress/courses/A': () => Response.json({ lessons: [] }) };
    await show();
    expect(courses()).toEqual(['Course A']);
    expect(document.querySelector('.qm-dash-top')).toBeNull();
  });

  it.each([['off', { enabled: false }], ['in maintenance', { maintenance: true }]])('shows only the other student their courses with gamification %s', async (_, gamification) => {
    answers['/profile/v1/me'] = () => Response.json({ userId: 'U' });
    await show({ gamification });
    expect(courses()).toEqual(['Course A']);
    answers['/profile/v1/me'] = () => Response.json({ userId: 'OTHER' });
    answers['/content/v1/progress'] = started('B');
    calls = [];
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await settle();
    expect(calls).toContain('/api/profile/v1/me');
    expect(courses()).toEqual(['Course B']);
    // Nothing is asked of the module that is off.
    expect(calls.filter((url) => url.includes('/gamification/'))).toEqual([]);
  });

  it('asks a signed-out visitor to sign in, once', async () => {
    const out = () => new Response(null, { status: 401 });
    answers['/content/v1/progress'] = out;
    answers['/progress/courses/A'] = out;
    await show();
    expect(document.querySelectorAll('a[href*="/en/sign-in"]')).toHaveLength(1);
    expect(document.querySelector('.qm-dash')).toBeNull();
    expect(text()).not.toContain('Course A');
  });
  const hangs = () => new Promise<Response>(() => undefined);
  const back = async () => {
    await act(async () => void document.dispatchEvent(new Event('visibilitychange')));
    await settle();
  };
  const signIn = () => document.querySelector('a[href*="/en/sign-in"]');
  const off = { gamification: { enabled: false } };

  it('brings the courses back to a student who signs in again, with gamification off', async () => {
    answers['/profile/v1/me'] = () => Response.json({ userId: 'U' });
    await show(off);
    answers['/profile/v1/me'] = () => new Response(null, { status: 401 });
    await back();
    expect(signIn()).not.toBeNull();
    answers['/profile/v1/me'] = () => Response.json({ userId: 'U' });
    await back();
    expect(courses()).toEqual(['Course A']);
  });

  it('asks the courses again when the same student signs in in another tab after they said 401', async () => {
    const out = () => new Response(null, { status: 401 });
    const kept = { progress: answers['/content/v1/progress'], lessons: answers['/progress/courses/A'] };
    Object.assign(answers, { '/content/v1/progress': out, '/progress/courses/A': out, '/profile/v1/me': () => Response.json({ userId: 'U' }) });
    await show(off);
    expect(signIn()).not.toBeNull();
    Object.assign(answers, { '/content/v1/progress': kept.progress, '/progress/courses/A': kept.lessons });
    await back();
    expect(courses()).toEqual(['Course A']);
  });

  it('keeps the place of the island while it is on its way', async () => {
    answers['/gamification/v1/island'] = hangs;
    await show();
    expect(document.querySelector('.qm-dash-top > .qm-dash-sky')).not.toBeNull();
    expect(courses()).toEqual(['Course A']);
  });

  it('loads the 3D scene only after the courses, also when their progress never comes', async () => {
    vi.useFakeTimers();
    answers['/content/v1/progress'] = hangs;
    const after = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
    await act(async () => root.render(<ModuleStatusContext value={{ statuses: {}, settled: true }}><DashboardView locale="en" owner="U" /></ModuleStatusContext>));
    // In steps: an effect runs when `act` ends, and the idle time comes after it.
    for (let i = 0; i < 4; i++) {
      await after(500);
      await act(() => vi.dynamicImportSettled());
    }
    expect(document.querySelector('.qm-hero-picture')).not.toBeNull();
    expect(createScene).not.toHaveBeenCalled();
    await after(1_000);
    await act(() => vi.dynamicImportSettled());
    await after(0);
    expect(createScene).toHaveBeenCalled();
  });

  it('does not move the cards up under the focus when the island fails', async () => {
    let fail: () => void = () => undefined;
    answers['/gamification/v1/island'] = () => new Promise<Response>((resolve) => (fail = () => resolve(new Response(null, { status: 503 }))));
    await show();
    document.querySelector<HTMLElement>('.qm-active a')?.focus();
    fail();
    await settle();
    expect(document.querySelector('.qm-dash-sky')).not.toBeNull();
    await act(async () => (document.activeElement as HTMLElement).blur());
    await settle();
    expect(document.querySelector('.qm-dash-top')).toBeNull();
  });

  it('says that the progress cannot be shown over the choice of courses', async () => {
    answers['/content/v1/progress'] = () => new Response(null, { status: 404 });
    await show(off);
    expect(document.querySelector('.qm-active-choose p')?.textContent).toBe(activeMessages('en').unknown);
  });

  it('keeps the courses when the mastery is null', async () => {
    answers['/adaptive/v1/mastery'] = () => Response.json(null);
    await show();
    expect(courses()).toEqual(['Course A']);
  });
});
