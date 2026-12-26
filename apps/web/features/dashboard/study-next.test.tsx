// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { ModuleStatusContext } from '../../components/shell/module-status';
import { DashboardView } from './dashboard-view';
import { dashboardMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));
vi.mock('../readiness/readiness', () => ({ Readiness: () => null }));

const m = dashboardMessages('en');
const lesson = (id: string) => ({ recommendationId: `R-${id}`, type: 'lesson', id, courseId: 'C', reasonCode: 'NEXT_LESSON', reason: { en: `Because ${id}`, sv: 'x' } });
const dashboard = { progress: [], strengths: [], weaknesses: [], reviewToday: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 0, longest: 0 }, topRecommendation: lesson('SV') };

describe('"Study next" on the loaded dashboard', () => {
  let root: Root;
  let live: string[];
  const card = () => document.querySelector('.qm-dash-next');
  const show = () =>
    act(async () => root.render(<ModuleStatusContext value={{ statuses: parseClientConfig({}), settled: true }}><DashboardView locale="en" /></ModuleStatusContext>));

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('fetch', async (url: string) => {
      if (url.endsWith('/dashboard')) return Response.json(dashboard);
      if (url.endsWith('/recommendations')) return Response.json({ items: [lesson('SV'), lesson('EN')] });
      if (url.endsWith('/dismiss')) return new Response(null, { status: 204 });
      if (url.endsWith('catalog.json')) return Response.json({ locale: 'en', courses: [] });
      if (url === '/content/v1/en/courses/C/outline.json') return Response.json({ courseId: 'C', title: 'C', chapters: [{ chapterId: 'K', title: 'K', lessons: live.map((lessonId) => ({ lessonId, title: lessonId })) }] });
      return new Response(null, { status: 404 });
    });
    root = createRoot(document.body.appendChild(document.createElement('div')));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('passes a lesson that is only live in Swedish, also after "Remind me tomorrow"', async () => {
    live = ['EN'];
    await show();
    await vi.waitFor(() => expect(card()?.querySelector('a')?.getAttribute('href')).toBe('/en/courses/C/lessons/EN'));
    await act(async () => card()?.querySelector('button')?.click());
    await vi.waitFor(() => expect(card()?.textContent).toContain(m.noRecommendation));
    expect(card()?.querySelector('a')?.getAttribute('href')).toBe('/en/courses');
  });

  it('shows the next step when no recommendation opens', async () => {
    live = [];
    await show();
    await vi.waitFor(() => expect(card()?.textContent).toContain(m.noCourses));
  });
});
