import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const COURSE = '01JTESTCMSC0VRSE0000000001';
const [L1, L2, EX] = ['01JTESTCMS1ESS0N0000000001', '01JTESTCMS1ESS0N0000000002', '01JTESTCMSEXERC1SE000000001'];
const lesson = (lessonId: string, en: string, sv: string) => ({ lessonId, title: { en, sv } });
const entry = (itemId: string, over: object = {}) => ({ itemId, itemType: 'lesson', title: { en: 'Limits', sv: 'Gränsvärden' }, version: 1, locales: ['sv'], state: 'approved', ...over });
const job = (status: string, error?: string) => ({ version: 1, status, ...(error === undefined ? {} : { error }) });

let lang = 'en';
let groups: string[] = [];
let lessons = [lesson(L1, 'Limits', 'Gränsvärden'), lesson(L2, 'Series', 'Serier')];
let state = 'draft';
let entries: unknown[] = [];
let reviewOk = true;
const paths: string[] = [];

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': lang }) }));
vi.mock('next/navigation', () => ({ redirect: vi.fn(), useRouter: () => ({ refresh: vi.fn(), replace: vi.fn() }) }));
vi.mock('./actions', () => ({ cmsAction: vi.fn(), runBatch: vi.fn() }));
vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups }, title: 'Content' }),
  callAdmin: async (_: unknown, path: string) => {
    paths.push(path);
    if (path.includes('/review')) return reviewOk ? { ok: true, body: { items: entries, nextCursor: null } } : { ok: false, status: 503, code: 'DEPENDENCY_UNAVAILABLE' };
    const course = { courseId: COURSE, title: { en: 'Calculus', sv: 'Analys' }, state, premium: false, chapters: [], updatedAt: 'T1', topics: [], lessons };
    return { ok: true, body: { items: [course], nextCursor: null } };
  },
}));
vi.mock('../../app/api/admin/v1/cms/courses/route', () => ({ GET: vi.fn() }));
vi.mock('../../app/api/admin/v1/cms/courses/[courseId]/review/route', () => ({ GET: vi.fn() }));
vi.mock('../ops/ops.css', () => ({}));
vi.mock('./pipeline.css', () => ({}));

const { default: ContentPage } = await import('../../app/(app)/(console)/content/page');
const render = async () => renderToStaticMarkup(await ContentPage({ searchParams: Promise.resolve({}) }));

beforeEach(() => {
  lang = 'en';
  groups = ['cms-editor', 'cms-reviewer'];
  lessons = [lesson(L1, 'Limits', 'Gränsvärden'), lesson(L2, 'Series', 'Serier')];
  state = 'draft';
  reviewOk = true;
  paths.length = 0;
  entries = [
    entry(L1),
    entry(L1, { locales: ['en'], version: 2, publishJob: job('failed', 'CONTEXT_PACK_TOO_LARGE') }),
    entry(L2, { publishJob: job('running') }),
    entry(EX, { itemType: 'exercise', locales: ['en', 'sv'] }),
  ];
});

describe('course pipeline page', () => {
  it('shows the steps, the next step with its code note, the failure and what waits for what', async () => {
    const html = await render();
    expect(paths).toContain(`/cms/courses/${COURSE}/review?limit=50`);
    expect(html).toContain('aria-label="Course steps"');
    expect(html).toMatch(/data-state="now"[^>]*aria-current="step"/);
    expect(html).toContain('Publish 2 approved lessons');
    expect(html).toContain('Publish 2</button>');
    expect(html).toContain('Asks for one authenticator code.');
    expect(html).toContain('role="alert" class="qp-alert"');
    expect(html).toContain('1 version failed to publish');
    expect(html).toContain('<code>CONTEXT_PACK_TOO_LARGE</code>');
    expect(html).toContain('Waits for lessons');
    expect(html).toContain('Hidden');
    expect(html).toContain('cached for about 5 minutes');
  });

  it('names the state of each version in words, in each language of each lesson', async () => {
    const html = await render();
    expect(html).toContain('aria-label="Lessons: 1 approved, 1 publishing, 1 failed"');
    const table = html.slice(html.indexOf('<table'), html.indexOf('</table>'));
    expect(table).toContain('<span aria-hidden="true">✕</span> Failed');
    expect(table).toContain('<span aria-hidden="true">↻</span> Publishing');
    expect(table).toContain('aria-label="Select Limits / Gränsvärden"');
    expect(table).not.toContain('aria-label="Select Series');
  });

  it('asks the role that the step needs, and gives an editor no publish button', async () => {
    groups = ['cms-editor'];
    const html = await render();
    expect(html).toContain('Your roles do not allow this step. It needs cms-reviewer.');
    expect(html).not.toContain('name="code"');
    expect(html.slice(html.indexOf('<table'), html.indexOf('</table>'))).not.toContain('type="checkbox"');
  });

  it('leads an empty course to the import', async () => {
    lessons = [];
    entries = [];
    const html = await render();
    expect(html).toContain('Import the course files');
    expect(html).toContain(`<a class="qa-primary qp-linkbtn" href="/content/import?course=${COURSE}">`);
  });

  it('says that nothing waits when everything is live, and does not claim which language', async () => {
    state = 'published';
    entries = [];
    const html = await render();
    expect(html).toContain('Nothing waits for a step');
    expect(html).toContain('Not reported');
    expect(html).not.toContain('Hidden');
  });

  it('says so when the review list cannot be read, and keeps the structure', async () => {
    reviewOk = false;
    const html = await render();
    expect(html).toContain('Could not load the pipeline.');
    expect(html).not.toContain('qp-steps');
    expect(html).toContain('Course structure');
  });

  it('speaks Swedish', async () => {
    lang = 'sv';
    const html = await render();
    expect(html).toContain('Publicera 2 godkända lektioner');
    expect(html).toContain('1 version kunde inte publiceras');
    expect(html).toContain('Väntar på lektioner');
  });
});
