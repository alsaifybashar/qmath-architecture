import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { parseClientConfig } from '../../components/shell/client-config';
import { shellMessages } from '../../components/shell/messages';
import { ModuleStatusContext } from '../../components/shell/module-status';
import Page from '../../app/[locale]/(app)/dashboard/page';
import type { Dashboard, Recommendation } from './api';
import { dashboardMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));
// A marker, because the real one starts as the same course link that 'later' shows.
vi.mock('./next-step', async (importOriginal) => ({ ...(await importOriginal<object>()), FoundStep: () => <p>NEXT STEP</p> }));
vi.mock('../readiness/readiness', () => ({ Readiness: () => <p>READINESS</p> }));
const { DashboardPage, nextOf, putOff } = await import('./dashboard-view');

const m = dashboardMessages('en');
const loaded: Dashboard = { progress: [], strengths: [], weaknesses: [], studyHabits: { avgSessionMin: 0, activeDaysLast30: 0 }, streak: { current: 0, longest: 0 } } as never;
const rec = (id: string) => ({ recommendationId: id, type: 'lesson', id: 'L', courseId: 'C', reason: { en: `Because ${id}`, sv: 'x' } }) as unknown as Recommendation;
const html = (props: Partial<Parameters<typeof DashboardPage>[0]>) =>
  renderToStaticMarkup(<DashboardPage locale="en" dashboard={loaded} next={null} slow={false} busy={false} catalog={{ state: 'loading' }} onLater={() => {}} {...props} />);

describe('the next step on the dashboard', () => {
  it('stands in for a missing recommendation, and gives way to one', () => {
    expect(html({})).toContain('NEXT STEP');
    expect(html({ next: rec('R1') })).toContain('Because R1');
    expect(html({ next: rec('R1') })).not.toContain('NEXT STEP');
  });

  it('does not flash while it is being checked which recommendation opens, but does not wait long', () => {
    expect(html({ next: undefined })).toContain(`<p role="status">${m.findingNext}</p>`);
    expect(html({ next: undefined })).not.toContain('NEXT STEP');
    expect(html({ next: undefined, slow: true })).toContain('NEXT STEP');
    expect(html({ next: undefined, dashboard: 'failed' })).toContain('NEXT STEP');
  });

  it('names the topic of a recommendation and leads to its practice, also without the catalogue', () => {
    const weak = { ...rec('R1'), type: 'exercise', topicId: 'T1' };
    const catalog = { state: 'ok', data: { locale: 'en', courses: [{ courseId: 'C', title: 'Calculus', premium: false, topics: [{ topicId: 'T1', title: 'Limits' }] }] } } as const;
    expect(html({ next: weak, catalog: catalog as never })).toContain('Because R1: Limits');
    const bare = html({ next: weak });
    expect(bare).toContain('<p>Because R1</p>');
    expect(bare).toContain('href="/en/practice/C/T1"');
  });

  it('shows one loading text at a time while the dashboard is slow', () => {
    const page = html({ dashboard: undefined, next: undefined, slow: true });
    expect(page).toContain(m.loading);
    expect(page).toContain('hidden=""');
    expect(html({ dashboard: undefined, next: null, slow: true })).not.toContain('hidden=""');
  });

  it('says that it is working after "Remind me tomorrow"', () => {
    expect(html({ next: rec('R1'), busy: true })).toContain(`<span role="status">${m.findingNext}</span>`);
    expect(html({ next: rec('R1'), busy: true })).toContain('aria-disabled="true"');
    expect(html({ next: rec('R1') })).not.toContain(m.findingNext);
  });

  it.each([loaded, 'failed', 'maintenance'] as const)('leads to the mistakes, also without the adaptive module', (dashboard) => {
    expect(html({ dashboard })).toContain(`<a href="/en/mistakes">${m.toMistakes}</a>`);
  });

  it('shows the link to the mistakes only when the cards above it are there, or late', () => {
    expect(html({ dashboard: undefined })).not.toContain(m.toMistakes);
    expect(html({ dashboard: undefined, slow: true })).toContain(m.toMistakes);
  });

  it('is there with the adaptive module down', () => {
    const page = html({ dashboard: 'failed' });
    expect(page).toContain(m.hidden);
    expect(page).toContain('NEXT STEP');
    expect(page).not.toContain(m.progressHeading);
  });

  it('does not wait for a hanging adaptive call, nor flash during a normal one', () => {
    expect(html({ dashboard: undefined })).not.toContain('NEXT STEP');
    expect(html({ dashboard: undefined, slow: true })).toContain('NEXT STEP');
    expect(html({ dashboard: undefined, slow: true })).toContain(m.loading);
  });

  it('offers no lesson after "Remind me tomorrow", only the courses', () => {
    const page = html({ next: 'later' });
    expect(page).not.toContain('NEXT STEP');
    expect(page).toContain('href="/en/courses"');
  });

  it('asks a signed-out visitor to sign in', () => {
    expect(html({ dashboard: 'signedOut', slow: true })).not.toContain('NEXT STEP');
  });
});

describe('exam readiness on the dashboard', () => {
  it('does not depend on the adaptive dashboard, but needs a signed-in student', () => {
    for (const dashboard of [loaded, 'failed', 'maintenance', undefined] as const) expect(html({ dashboard })).toContain('READINESS');
    expect(html({ dashboard: 'signedOut' })).not.toContain('READINESS');
  });
});

describe('the dashboard page', () => {
  const page = async (modules: object, locale = 'en') =>
    renderToStaticMarkup(
      <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>{await Page({ params: Promise.resolve({ locale }) })}</ModuleStatusContext>,
    );

  it.each([['in maintenance', { maintenance: true }], ['flagged off', { enabled: false }]])('keeps the next step below the notice with adaptive %s', async (_, adaptive) => {
    for (const locale of ['en', 'sv'] as const) {
      const html = await page({ adaptive }, locale);
      expect(html.indexOf(shellMessages(locale).maintenanceHeading)).toBeGreaterThan(-1);
      expect(html.indexOf('NEXT STEP')).toBeGreaterThan(html.indexOf(shellMessages(locale).maintenanceHeading));
      expect(html).not.toContain(dashboardMessages(locale).loading);
      expect(html).not.toContain(dashboardMessages(locale).hidden);
    }
  });

  it('shows only the dashboard while adaptive is available', async () => {
    const html = await page({ planner: { maintenance: true } });
    expect(html).toContain(m.loading);
    expect(html).not.toContain('NEXT STEP');
    expect(html).not.toContain(shellMessages('en').maintenanceHeading);
  });
});

describe('nextOf', () => {
  it('stays put off after a reload, unless there is another recommendation or nothing is snoozed', () => {
    expect(nextOf({ recommendationSnoozed: true })).toBe('later');
    expect(nextOf({ topRecommendation: rec('R2'), recommendationSnoozed: true })).toEqual(rec('R2'));
    expect(nextOf({ recommendationSnoozed: false })).toBeNull();
    expect(nextOf({})).toBeNull();
  });
});

describe('putOff', () => {
  const api = (dismissed: boolean, items?: Recommendation[]) => ({
    dismiss: async () => (dismissed ? { ok: true as const, body: undefined } : { ok: false as const, status: 503 }),
    recommendations: async () => (items ? { ok: true as const, body: { items } } : { ok: false as const, status: 503 }),
  });

  const catalog = Promise.resolve({ state: 'error' as const });

  it('shows the next other recommendation, or marks it put off', async () => {
    const open = async (items: readonly Recommendation[]) => items[0];
    expect(await putOff(rec('R1'), 'en', catalog, api(true, [rec('R1'), rec('R2')]), open)).toEqual(rec('R2'));
    expect(await putOff(rec('R1'), 'en', catalog, api(true, [rec('R1')]), open)).toBe('later');
    expect(await putOff(rec('R1'), 'en', catalog, api(true), open)).toBe('later');
    expect(await putOff(rec('R1'), 'en', catalog, api(false), open)).toBeUndefined();
  });

  it('stays put off when no other recommendation opens', async () => {
    expect(await putOff(rec('R1'), 'en', catalog, api(true, [rec('R2')]), async () => undefined)).toBe('later');
  });
});
