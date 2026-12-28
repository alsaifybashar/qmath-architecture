import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AppNav } from './app-nav';
import { parseClientConfig } from './client-config';
import { shellMessages } from './messages';
import { ModuleGate } from './module-gate';
import { CONFIG_TIMEOUT_MS, ModuleStatusContext, watchClientConfig } from './module-status';

// The bundles a student would load, with premium items; dynamic islands (lesson body, exercises) render nothing here.
const catalog = { courses: [{ courseId: 'c1', title: 'Calculus', premium: true }] };
const outline = { courseId: 'c1', title: 'Calculus', chapters: [{ chapterId: 'ch1', title: 'Basics', lessons: [{ lessonId: 'l1', title: 'Limits', premium: true, bundlePath: '/content/v1/en/l1.json' }] }] };
const lesson = { lessonId: 'l1', courseId: 'c1', version: 3, title: 'Limits', body: '# Limits' };
vi.mock('../../features/lessons/use-bundle', () => ({
  useBundle: (path: string | undefined) =>
    path === undefined ? { state: 'loading' } : { state: 'ok', data: path.endsWith('catalog.json') ? catalog : path.endsWith('outline.json') ? outline : lesson },
}));
vi.mock('next/dynamic', () => ({ default: () => () => null }));
vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));

const { CourseCatalog, CourseOutlineView, LessonView } = await import('../../features/lessons/views');

const OFF = parseClientConfig({ modules: { tutor: { enabled: false }, billing: { enabled: false } } });
const render = (node: ReactNode, value: { statuses: typeof OFF; settled: boolean }) =>
  renderToStaticMarkup(<ModuleStatusContext value={value}>{node}</ModuleStatusContext>);
const { mainNav, sections, account, unavailableBadge, unread } = shellMessages('en');
const pages = [
  <AppNav key="nav" locale="en" messages={{ mainNav, sections, account, unavailableBadge, unread }} />,
  <CourseCatalog key="catalog" locale="en" />,
  <CourseOutlineView key="outline" locale="en" courseId="c1" />,
  <LessonView key="lesson" locale="en" courseId="c1" lessonId="l1" />,
];
const upsell = /href="\/en\/(tutor|pricing|billing)|Premium|Ask the tutor/;

describe('free launch: tutor and billing flagged off', () => {
  it('renders no tutor entry, tutor link or Premium badge on the nav, the catalog, the outline and a lesson', () => {
    for (const page of pages) expect(render(page, { statuses: OFF, settled: true })).not.toMatch(upsell);
    expect(render(pages[0], { statuses: OFF, settled: true })).toContain('href="/en/courses"');
  });

  it('holds back only the launch-switched modules before client.json settles, so nothing flashes', () => {
    for (const page of pages) expect(render(page, { statuses: {}, settled: false })).not.toMatch(upsell);
    const nav = render(pages[0], { statuses: {}, settled: false });
    expect(nav).toContain('href="/en/courses"');
    expect(nav).not.toContain('href="/en/tutor"');
  });

  it('drops the inbox when notifications are flagged off, but always keeps the account link', () => {
    const off = parseClientConfig({ modules: { notifications: { enabled: false }, profile: { enabled: false } } });
    const nav = render(pages[0], { statuses: off, settled: true });
    expect(nav).not.toContain('href="/en/inbox"');
    expect(nav).toContain('href="/en/account"');
    expect(render(pages[0], { statuses: {}, settled: false })).toContain('href="/en/inbox"');
  });

  it('mounts a gated module before settling unless it is launch-switched', () => {
    const gate = (module: 'tutor' | 'exams') => render(<ModuleGate module={module} locale="en" messages={shellMessages('en')}>child</ModuleGate>, { statuses: {}, settled: false });
    expect([gate('tutor'), gate('exams')]).toEqual(['', 'child']);
  });

  it('announces a module that is not available, and leads on to the courses', () => {
    const html = render(<ModuleGate module="tutor" locale="en" messages={shellMessages('en')}>child</ModuleGate>, { statuses: OFF, settled: true });
    expect(html).toMatch(/^<div role="status".*Temporarily unavailable.*href="\/en\/courses"/s);
    expect(html).not.toContain('child');
  });
});

describe('watchClientConfig', () => {
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  it('settles fail-open after 5 s when the fetch never answers', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const settle = vi.fn();
      watchClientConfig(() => new Promise<Response>(() => undefined), settle);
      vi.advanceTimersByTime(CONFIG_TIMEOUT_MS - 1);
      expect(settle).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(settle).toHaveBeenCalledExactlyOnceWith(undefined);
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles with everything available when the fetch fails, with the statuses when it answers, and not after cleanup', async () => {
    const failed = vi.fn();
    watchClientConfig(() => Promise.reject(new Error('offline')), failed);
    const answered = vi.fn();
    watchClientConfig(async () => Response.json({ modules: { tutor: { enabled: false } } }), answered);
    const unmounted = vi.fn();
    watchClientConfig(async () => Response.json({}), unmounted)();
    await tick();
    expect(failed).toHaveBeenCalledExactlyOnceWith(undefined);
    expect(answered).toHaveBeenCalledExactlyOnceWith({ tutor: { available: false, off: true } });
    expect(unmounted).not.toHaveBeenCalled();
  });

  it('fails open: a config that could not be read shows the tutor and the Premium badges', () => {
    const html = pages.map((page) => render(page, { statuses: {}, settled: true })).join('');
    expect(html).toContain('href="/en/tutor"');
    expect(html).toContain('Ask the tutor about this lesson');
    expect(html).toContain('Premium');
  });
});
