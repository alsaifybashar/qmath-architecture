// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { FocusDock } from '../island/focus/dock';
import { DashboardView } from './dashboard-view';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));

const lessons = (courseId: string) => ['1', '2'].map((n) => ({ lessonId: `${courseId}${n}`, title: `Lesson ${courseId}${n}` }));
const outline = (courseId: string) => () => Response.json({ courseId, title: courseId, chapters: [{ chapterId: 'K', title: 'K', lessons: lessons(courseId) }] });
const started = (courseId: string) => () => Response.json({ items: [{ courseId, lessonsCompleted: 0, lessonsTotal: 2 }] });

describe('DashboardView', () => {
  let root: Root;
  let answers: Record<string, () => Response>;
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
});
