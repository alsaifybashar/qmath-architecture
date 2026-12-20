import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { draftOfTemplate, percentOf, TEMPLATE_MAX_MINUTES } from './template';

vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'accept-language': 'en' }) }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock('./actions', () => ({ saveTemplate: vi.fn(), saveDraft: vi.fn(), saveQuestion: vi.fn(), requestUpload: vi.fn(), cmsAction: vi.fn() }));

const { cmsMessages } = await import('./messages');
const { TemplateEditor } = await import('./editor');
const { PublishJob } = await import('./views');
const m = await cmsMessages();
const COURSE = '01JTESTCMSC0VRSE0000000001';
const ID = '01JTESTCMS00000000000000A1';
const TEMPLATE = {
  templateId: ID, version: 3, courseId: COURSE, title: { en: 'Final', sv: 'Slutprov' }, durationSec: 5400, questionCount: 12,
  passRatio: 0.7, premium: true, selection: { topicIds: [ID], types: ['mc' as const] },
};

describe('template draft', () => {
  it('shows seconds as minutes and a ratio as a percentage', () => {
    expect(TEMPLATE_MAX_MINUTES).toBe(240);
    expect(percentOf(0.7)).toBe(70);
    expect(percentOf(2 / 3)).toBe(66.67);
    expect(draftOfTemplate(TEMPLATE)).toEqual({ titleEn: 'Final', titleSv: 'Slutprov', minutes: '90', questionCount: '12', passPercent: '70', topicIds: ID, types: ['mc'], premium: true });
    expect(draftOfTemplate({ ...TEMPLATE, selection: {} }).types).toEqual([]);
  });
});

describe('TemplateEditor', () => {
  const render = (templateId?: string) =>
    renderToStaticMarkup(createElement(TemplateEditor, { courseId: COURSE, ...(templateId === undefined ? {} : { templateId }), initial: draftOfTemplate(TEMPLATE), m }));

  it('labels every field, limits the duration to 4 hours and groups the question types', () => {
    const html = render();
    for (const label of [m.titleEn, m.titleSv, m.minutes, m.questionCount, m.passPercent, m.topicIdsTemplate]) expect(html).toContain(`<label>${label}<input`);
    expect(html).toMatch(/<label><input type="checkbox" name="premium" checked="" value="true"\/> Premium<\/label>/);
    expect(html).toContain(`max="240"`);
    expect(html).toContain('At most 4 hours (240 minutes).');
    expect(html).toContain('aria-describedby="qc-minutes-hint"');
    expect(html).toContain(`<legend>${m.questionTypes}</legend>`);
    expect(html).toContain('<label><input type="checkbox" name="types" checked="" value="mc"/> Multiple choice</label>');
    expect(html).toContain(m.templateNote.replace("'", '&#x27;'));
    expect(html).toContain(m.saveTemplate);
    expect(html).not.toContain('name="templateId"');
  });

  it('says an edit saves a new version', () => {
    const html = render(ID);
    expect(html).toContain(`name="templateId" value="${ID}"`);
    expect(html).toContain(m.editTemplateHint);
    expect(html).toContain(m.saveTemplateVersion);
  });
});

describe('PublishJob', () => {
  const render = (status: 'QUEUED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | undefined, publishedVersion: number | undefined) =>
    renderToStaticMarkup(createElement(PublishJob, { status, publishedVersion, version: 3, m }));

  it('is running until the version is published or the job ends, and announces each state', () => {
    expect(render('QUEUED', 2)).toBe(`<p role="status">${m.jobRunning}</p>`);
    expect(render(undefined, undefined)).toContain(m.jobRunning);
    expect(render('QUEUED', 3)).toContain(m.jobDone);
    expect(render('SUCCEEDED', 2)).toContain(m.jobDone);
    expect(render('FAILED', 2)).toBe(`<p role="alert" class="qo-error">${m.jobFailed}</p>`);
  });
});
