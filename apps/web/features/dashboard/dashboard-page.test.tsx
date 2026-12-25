import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Dashboard, Recommendation } from './api';
import { dashboardMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en/dashboard' }));
// A marker, because the real one starts as the same course link that 'later' shows.
vi.mock('./next-step', async (importOriginal) => ({ ...(await importOriginal<object>()), NextStep: () => <p>NEXT STEP</p> }));
const { DashboardPage, putOff } = await import('./dashboard-view');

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

describe('putOff', () => {
  const api = (dismissed: boolean, items?: Recommendation[]) => ({
    dismiss: async () => (dismissed ? { ok: true as const, body: undefined } : { ok: false as const, status: 503 }),
    recommendations: async () => (items ? { ok: true as const, body: { items } } : { ok: false as const, status: 503 }),
  });

  it('shows the next other recommendation, or marks it put off', async () => {
    expect(await putOff(rec('R1'), api(true, [rec('R1'), rec('R2')]))).toEqual(rec('R2'));
    expect(await putOff(rec('R1'), api(true, [rec('R1')]))).toBe('later');
    expect(await putOff(rec('R1'), api(true))).toBe('later');
    expect(await putOff(rec('R1'), api(false))).toBeUndefined();
  });
});
