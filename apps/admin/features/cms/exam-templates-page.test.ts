import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const ID = '01JTESTCMS00000000000000A1';
const OTHER = '01JTESTCMS00000000000000B2';
const COURSE = '01JTESTCMSC0VRSE0000000001';
const TEMPLATE = {
  templateId: ID, version: 2, courseId: COURSE, title: { en: 'Final', sv: 'Slutprov' }, durationSec: 5400, questionCount: 12, passRatio: 0.7, premium: false,
};

const COURSE_BODY = { ok: true, body: { courseId: COURSE, title: { en: 'Calculus', sv: 'Analys' }, topics: [{ topicId: OTHER, title: { en: 'Limits', sv: 'Gränsvärden' } }] } };
let course: unknown = COURSE_BODY;

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': 'en' }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('./actions', () => ({ saveTemplate: vi.fn(), saveDraft: vi.fn(), saveQuestion: vi.fn(), requestUpload: vi.fn() }));
vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups: ['cms-editor'] }, title: 'Content' }),
  callAdmin: async (_h: unknown, path: string) => {
    if (path.startsWith('/cms/exam-templates')) return { ok: true, body: { items: [TEMPLATE], nextCursor: null } };
    if (path.startsWith('/cms/items/')) return { ok: true, body: { itemId: ID, itemType: 'examTemplate', state: 'published', latestVersion: 2, publishedVersion: 1 } };
    return course;
  },
}));
vi.mock('../../app/api/admin/v1/cms/courses/[courseId]/route', () => ({ GET: vi.fn() }));
vi.mock('../../app/api/admin/v1/cms/exam-templates/route', () => ({ GET: vi.fn() }));
vi.mock('../../app/api/admin/v1/cms/items/[itemId]/route', () => ({ GET: vi.fn() }));
vi.mock('../ops/ops.css', () => ({}));

const { default: ExamTemplatesPage } = await import('../../app/(app)/(console)/content/exam-templates/page');
const render = async (q: Record<string, string>) => renderToStaticMarkup(await ExamTemplatesPage({ searchParams: Promise.resolve({ course: COURSE, ...q }) }));

describe('exam templates page', () => {
  it('lists each template with its state and versions, naming it in each row link for screen readers', async () => {
    const html = await render({});
    expect(html).toContain('<td class="qo-num">90 min</td>');
    expect(html).toContain('<td>Published</td><td class="qo-num">2</td><td class="qo-num">1</td>');
    expect(html).toContain('Edit exam template<span class="qo-sr">: <span lang="en">Final</span> / <span lang="sv">Slutprov</span></span>');
    expect(html).toContain('Review and publish<span class="qo-sr">: <span lang="en">Final</span> / <span lang="sv">Slutprov</span></span>');
    expect(html).toContain('name="titleEn" value=""');
  });

  it('opens a listed template for a new version', async () => {
    const html = await render({ edit: ID });
    expect(html).toContain(`name="templateId" value="${ID}"`);
    expect(html).toContain('Save as new version');
    expect(html).toContain(`name="topicIds" value="${OTHER}"/> <span lang="en">Limits</span>`);
  });

  it('shows no form when the course does not load, so a save cannot drop the topics of a template', async () => {
    course = { ok: false, status: 503, code: 'DEPENDENCY_UNAVAILABLE' };
    const html = await render({ edit: ID });
    course = COURSE_BODY;
    expect(html).toContain('The topics could not be loaded.');
    expect(html).not.toContain('name="titleEn"');
  });

  it('shows a notice instead of the create form for a template not on this page, so no duplicate is created', async () => {
    const html = await render({ edit: OTHER });
    expect(html).toContain('This template is not on this page; open it from the list.');
    expect(html).not.toContain('name="titleEn"');
  });

  it('sends a missing or malformed course back to the content page', async () => {
    await expect(ExamTemplatesPage({ searchParams: Promise.resolve({ course: '../x' }) })).rejects.toThrow('redirect:/content');
  });
});
