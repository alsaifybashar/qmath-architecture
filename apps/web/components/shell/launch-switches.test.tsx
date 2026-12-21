import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AppNav } from './app-nav';
import { parseClientConfig } from './client-config';
import { shellMessages } from './messages';
import { ModuleStatusContext } from './module-status';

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
const { mainNav, sections, unavailableBadge } = shellMessages('en');
const pages = [
  <AppNav key="nav" locale="en" messages={{ mainNav, sections, unavailableBadge }} />,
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

  it('renders none of them before client.json settles either, so nothing flashes', () => {
    for (const page of pages) expect(render(page, { statuses: {}, settled: false })).not.toMatch(upsell);
  });

  it('fails open: a config that could not be read shows the tutor and the Premium badges', () => {
    const html = pages.map((page) => render(page, { statuses: {}, settled: true })).join('');
    expect(html).toContain('href="/en/tutor"');
    expect(html).toContain('Ask the tutor about this lesson');
    expect(html).toContain('Premium');
  });
});
