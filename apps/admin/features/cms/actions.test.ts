import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { path: string; init: { method?: string; body?: unknown }; params: unknown }[] = [];
const verified: string[] = [];
let codeAccepted = true;
let reply: { ok: boolean; body?: unknown; code?: string; status?: number; extra?: Record<string, unknown> } = { ok: true, body: {} };
/** Answers for the next calls, in order, before `reply`. */
let replies: (typeof reply | Error)[] = [];

vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups: ['cms-reviewer'] }, title: 'Content' }),
  callAdmin: async (_h: unknown, path: string, init: { method?: string; body?: unknown }, args?: { params: Promise<unknown> }) => {
    calls.push({ path, init, params: await args?.params });
    const next = replies.shift() ?? reply;
    if (next instanceof Error) throw next;
    return { ...next, correlationId: 'corr-1' };
  },
}));
vi.mock('@qmath/authz', () => ({
  createSessionClient: () => ({
    auth: {
      mfa: {
        listFactors: async () => ({ data: { totp: [{ id: 'f1' }] }, error: null }),
        challengeAndVerify: async (p: { code: string }) => {
          verified.push(p.code);
          return { error: codeAccepted ? null : new Error('invalid') };
        },
      },
    },
  }),
}));
let locale = 'en';
vi.mock('next/headers', () => ({ cookies: async () => ({}), headers: async () => new Headers({ 'accept-language': locale }) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
for (const route of [
  'courses',
  'courses/[courseId]/lessons',
  'courses/[courseId]/topics',
  'courses/[courseId]/exercises',
  'courses/[courseId]/import',
  'question-bank/[questionId]/exercise',
  'question-bank/[questionId]/exam-question',
  'items/[itemId]/unpublish',
  'items/[itemId]/versions',
  'items/[itemId]/versions/[version]/approve',
  'items/[itemId]/versions/[version]/publish',
  'items/[itemId]/versions/[version]/reject',
  'items/[itemId]/versions/[version]/submit',
]) {
  vi.doMock(`../../app/api/admin/v1/cms/${route}/route`, () => ({ POST: vi.fn() }));
}
vi.doMock('../../app/api/admin/v1/cms/courses/[courseId]/route', () => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.doMock('../../app/api/admin/v1/cms/courses/[courseId]/topics/[topicId]/route', () => ({ PUT: vi.fn() }));
vi.doMock('../../app/api/admin/v1/cms/courses/[courseId]/lessons/[lessonId]/route', () => ({ PUT: vi.fn() }));
vi.doMock('../../app/api/admin/v1/cms/question-bank/[questionId]/route', () => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.doMock('../../app/api/admin/v1/cms/courses/[courseId]/exam-questions/route', () => ({ POST: vi.fn() }));
vi.doMock('../../app/api/admin/v1/cms/courses/[courseId]/exam-templates/route', () => ({ POST: vi.fn() }));
vi.doMock('../../app/api/admin/v1/cms/exam-templates/[templateId]/route', () => ({ PUT: vi.fn() }));

const { BATCH_MAX } = await import('./batch-limits');
const { fieldName, formField } = await import('./error-text');
const { cmsMessages } = await import('./messages');
const { attachItem, cmsAction, importFile, runBatch, saveDraft, saveQuestion, saveTemplate } = await import('./actions');
const ID = '01JTESTCMS00000000000000A1';
const OTHER = '01JTESTCMS00000000000000A2';
const form = (fields: Record<string, string | string[]>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) for (const one of [v].flat()) f.append(k, one);
  return f;
};

beforeEach(() => {
  calls.length = 0;
  verified.length = 0;
  codeAccepted = true;
  reply = { ok: true, body: {} };
  replies = [];
  locale = 'en';
});

describe('runBatch', () => {
  const id = (n: number) => `01JTESTBATCH${String(n).padStart(14, '0')}`;
  const press = (step: string, entry: string[], code = '123456') => runBatch({}, form({ step, entry, code }));

  it('checks one code, then runs the step for each version in order through its own route', async () => {
    expect(await press('approve', [`${id(1)}.1`, `${id(1)}.2`, `${id(2)}.1`])).toEqual({
      results: [`${id(1)}.1`, `${id(1)}.2`, `${id(2)}.1`].map((entry) => ({ entry, ok: true, ref: 'corr-1' })),
    });
    expect(verified).toEqual(['123456']);
    expect(calls.map((c) => c.path)).toEqual([`/cms/items/${id(1)}/versions/1/approve`, `/cms/items/${id(1)}/versions/2/approve`, `/cms/items/${id(2)}/versions/1/approve`]);
    await press('submit', [`${id(1)}.1`], '');
    expect(verified).toHaveLength(1);
  });

  it('goes on after a refusal and gives each one its reason', async () => {
    replies = [
      { ok: false, status: 409, code: 'CONFLICT', extra: { missing: ['solution.sv', '<b>'] } },
      { ok: false, status: 403, code: 'FORBIDDEN' },
    ];
    expect((await press('publish', [`${id(1)}.1`, `${id(2)}.1`, `${id(3)}.1`])).results).toEqual([
      { entry: `${id(1)}.1`, ok: false, code: 'CONFLICT', missing: ['solution.sv'], ref: 'corr-1' },
      { entry: `${id(2)}.1`, ok: false, code: 'FORBIDDEN', ref: 'corr-1' },
      { entry: `${id(3)}.1`, ok: true, ref: 'corr-1' },
    ]);
  });

  it('goes on when a route throws, and names that version as failed', async () => {
    replies = [new Error('database gone')];
    expect((await press('approve', [`${id(1)}.1`, `${id(2)}.1`])).results).toEqual([
      { entry: `${id(1)}.1`, ok: false, code: 'INTERNAL' },
      { entry: `${id(2)}.1`, ok: true, ref: 'corr-1' },
    ]);
  });

  it('publishes one version of an item per press', async () => {
    expect((await press('publish', [`${id(1)}.1`, `${id(1)}.2`, `${id(2)}.1`])).results?.map((r) => r.code ?? r.ok)).toEqual([true, 'WAITING', true]);
    expect(calls).toHaveLength(2);
  });

  it('stops at the cap and at the time budget, leaving the rest out of the results', async () => {
    const many = Array.from({ length: BATCH_MAX + 5 }, (_, i) => `${id(i)}.1`);
    expect((await press('submit', many)).results).toHaveLength(BATCH_MAX);
    const clock = vi.spyOn(Date, 'now');
    let t = 0;
    clock.mockImplementation(() => (t += 6_000));
    expect((await press('submit', many)).results).toHaveLength(2);
    clock.mockRestore();
  });

  it('runs nothing for a refused code, another step or a malformed entry', async () => {
    codeAccepted = false;
    expect(await press('publish', [`${id(1)}.1`])).toEqual({ error: 'CODE_REJECTED' });
    for (const [step, entry] of [['reject', `${id(1)}.1`], ['toString', `${id(1)}.1`], ['submit', `${id(1)}.0`], ['submit', '../courses'], ['submit', `${id(1)}/1`]] as const) {
      expect(await press(step, [entry])).toEqual({ error: 'VALIDATION_FAILED' });
    }
    expect(await press('submit', [])).toEqual({ error: 'VALIDATION_FAILED' });
    expect(calls).toEqual([]);
  });
});

describe('importFile', () => {
  const file = { examQuestions: [] };
  it('sends one file to its course, and returns what was created or why it was refused', async () => {
    const created = { exercises: 0, examQuestions: 1, newTopics: [] };
    const existing = [{ path: 'lesson.title', name: 'A / B' }];
    replies = [{ ok: true, body: created }, { ok: false, status: 409, code: 'CONFLICT', extra: { existing } }, { ok: false, status: 400, code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'x', message: 'y' }] } }];
    expect(await importFile(ID, file)).toEqual({ created, ref: 'corr-1' });
    expect(calls).toEqual([{ path: `/cms/courses/${ID}/import`, init: { method: 'POST', body: file }, params: { courseId: ID } }]);
    expect(await importFile(ID, file)).toEqual({ error: 'CONFLICT', existing, ref: 'corr-1' });
    expect(await importFile(ID, file)).toEqual({ error: 'VALIDATION_FAILED', errors: [{ path: 'x', message: 'y' }], ref: 'corr-1' });
    expect(await importFile('../x', file)).toEqual({ error: 'VALIDATION_FAILED' });
    expect(calls).toHaveLength(3);
    replies = [{ ok: false, status: 400, code: 'VALIDATION_FAILED', extra: { errors: Array.from({ length: 21 }, () => ({ path: 'x', message: 'y' })) } }];
    expect((await importFile(ID, file)).errors).toHaveLength(20);
  });
});

describe('cmsAction', () => {
  it('submits without a code, and verifies a fresh code before approve, reject, publish and unpublish', async () => {
    await expect(cmsAction(form({ action: 'submit', itemId: ID, version: '3' }))).rejects.toThrow(`redirect:/content/items/${ID}?done=submit&ref=corr-1`);
    await expect(cmsAction(form({ action: 'approve', itemId: ID, version: '3', code: '123 456' }))).rejects.toThrow('done=approve');
    await expect(cmsAction(form({ action: 'reject', itemId: ID, version: '3', code: '123456', comments: ' fix the integral ' }))).rejects.toThrow('done=reject');
    await expect(cmsAction(form({ action: 'publish', itemId: ID, version: '3', code: '123456' }))).rejects.toThrow('done=publish');
    await expect(cmsAction(form({ action: 'unpublish', itemId: ID, code: '123456' }))).rejects.toThrow('done=unpublish');
    expect(verified).toEqual(['123456', '123456', '123456', '123456']);
    expect(calls).toEqual([
      { path: `/cms/items/${ID}/versions/3/submit`, init: { method: 'POST' }, params: { itemId: ID, version: '3' } },
      { path: `/cms/items/${ID}/versions/3/approve`, init: { method: 'POST' }, params: { itemId: ID, version: '3' } },
      { path: `/cms/items/${ID}/versions/3/reject`, init: { method: 'POST', body: { comments: 'fix the integral' } }, params: { itemId: ID, version: '3' } },
      { path: `/cms/items/${ID}/versions/3/publish`, init: { method: 'POST' }, params: { itemId: ID, version: '3' } },
      { path: `/cms/items/${ID}/unpublish`, init: { method: 'POST' }, params: { itemId: ID } },
    ]);
  });

  it('returns to the item with the publish job, so the page can follow it', async () => {
    const JOB = '01JTESTJ0B000000000000000A';
    reply = { ok: true, body: { jobId: JOB } };
    await expect(cmsAction(form({ action: 'publish', itemId: ID, version: '2', code: '123456' }))).rejects.toThrow(
      `redirect:/content/items/${ID}?done=publish&job=${JOB}&v=2&ref=corr-1`,
    );
    reply = { ok: true, body: { jobId: '../x' } };
    await expect(cmsAction(form({ action: 'publish', itemId: ID, version: '2', code: '123456' }))).rejects.toThrow(`redirect:/content/items/${ID}?done=publish&ref=corr-1`);
  });

  it('names what a refused publish still needs', async () => {
    reply = { ok: false, status: 409, code: 'CONFLICT', extra: { missing: ['title.sv'] } };
    await expect(cmsAction(form({ action: 'publish', itemId: ID, version: '2', code: '123456' }))).rejects.toThrow(
      `redirect:/content/items/${ID}?error=CONFLICT&missing=title.sv&ref=corr-1`,
    );
    reply = { ok: false, status: 409, code: 'CONFLICT', extra: { missing: ['emptyToleranceAndUnits'] } };
    await expect(cmsAction(form({ action: 'publish', itemId: ID, version: '2', code: '123456' }))).rejects.toThrow('error=CONFLICT&missing=emptyToleranceAndUnits&');
    reply = { ok: false, status: 409, code: 'CONFLICT', extra: { missing: ['variables', 'options'] } };
    await expect(cmsAction(form({ action: 'publish', itemId: ID, version: '2', code: '123456' }))).rejects.toThrow('error=CONFLICT&missing=options,variables&');
  });

  it('shows the route refusal of a self-approval with the audit reference', async () => {
    reply = { ok: false, status: 403, code: 'FORBIDDEN' };
    await expect(cmsAction(form({ action: 'approve', itemId: ID, version: '1', code: '123456' }))).rejects.toThrow(
      `redirect:/content/items/${ID}?error=FORBIDDEN&ref=corr-1`,
    );
  });

  it('lists what a refused publish is missing (ADR-0047), keeping only known names', async () => {
    reply = { ok: false, status: 409, code: 'CONFLICT', extra: { missing: ['solution.sv', '<script>', 'answerKey'] } };
    await expect(cmsAction(form({ action: 'publish', itemId: ID, version: '2', code: '123456' }))).rejects.toThrow(
      `redirect:/content/items/${ID}?error=CONFLICT&missing=answerKey,solution.sv&ref=corr-1`,
    );
  });

  it.each([
    ['a wrong code', '123456', false],
    ['a malformed code', '12ab56', true],
    ['no code', '', true],
  ])('refuses %s without calling the route', async (_label, code, accepted) => {
    codeAccepted = accepted;
    await expect(cmsAction(form({ action: 'publish', itemId: ID, version: '2', code }))).rejects.toThrow('error=CODE_REJECTED');
    expect(calls).toEqual([]);
  });

  it.each([
    ['an unknown action', { action: 'toString', itemId: ID, version: '1' }, 'redirect:/content'],
    ['a malformed item ID', { action: 'submit', itemId: '../courses', version: '1' }, 'redirect:/content'],
    ['a malformed version', { action: 'approve', itemId: ID, version: '0', code: '123456' }, 'error=VALIDATION_FAILED'],
    ['a malformed course ID', { action: 'lesson', courseId: 'x/../y', titleEn: 'a', titleSv: 'b' }, 'error=VALIDATION_FAILED'],
  ])('refuses %s before any code check or route call', async (_label, fields, to) => {
    await expect(cmsAction(form(fields))).rejects.toThrow(to);
    expect(verified).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("edits a course's title and description and sends its chapters and premium back unchanged", async () => {
    const chapters = [{ title: { en: 'One', sv: 'Ett' }, lessonIds: [ID] }];
    reply = { ok: true, body: { courseId: ID, title: { en: 'Old', sv: 'Gammal' }, state: 'published', premium: true, chapters, updatedAt: 'x' } };
    const fields = { action: 'editCourse', courseId: ID, updatedAt: 'T1', titleEn: ' Calculus ', titleSv: 'Analys', descriptionEn: 'Limits', descriptionSv: '' };
    await expect(cmsAction(form(fields))).rejects.toThrow('redirect:/content?done=courseSaved&ref=corr-1');
    const title = { en: 'Calculus', sv: 'Analys' };
    expect(calls).toEqual([
      { path: `/cms/courses/${ID}`, init: {}, params: { courseId: ID } },
      { path: `/cms/courses/${ID}`, init: { method: 'PUT', body: { title, description: { en: 'Limits', sv: '' }, chapters, premium: true, expectedUpdatedAt: 'T1' } }, params: { courseId: ID } },
    ]);
    await expect(cmsAction(form({ ...fields, descriptionEn: ' ' }))).rejects.toThrow('done=courseSaved');
    expect(calls[3]?.init.body).toEqual({ title, chapters, premium: true, expectedUpdatedAt: 'T1' });
  });

  it('writes nothing when the course cannot be read or a title is blank', async () => {
    reply = { ok: false, status: 404, code: 'NOT_FOUND' };
    await expect(cmsAction(form({ action: 'editCourse', courseId: ID, titleEn: 'a', titleSv: 'b' }))).rejects.toThrow('error=NOT_FOUND');
    expect(calls.map((c) => c.init.method)).toEqual([undefined]);
    await expect(cmsAction(form({ action: 'editCourse', courseId: ID, titleEn: 'a', titleSv: ' ' }))).rejects.toThrow('error=VALIDATION_FAILED');
    expect(calls).toHaveLength(1);
  });

  describe('chapter', () => {
    const [L1, L2, L3] = ['01JTESTCMS1ESS0N0000000001', '01JTESTCMS1ESS0N0000000002', '01JTESTCMS1ESS0N0000000003'];
    const title = { en: 'Calculus', sv: 'Analys' };
    const description = { en: 'About', sv: 'Om' };
    const one = { title: { en: 'One', sv: 'Ett' }, lessonIds: [L1, L2] };
    const two = { title: { en: 'Two', sv: 'Två' }, lessonIds: [L3] };
    const fields = { action: 'chapter', courseId: ID, updatedAt: 'T1', titleEn: ' New ', titleSv: 'Nytt', place: '1' };
    const saved = (lessonIds: string[]) => ({ title: { en: 'New', sv: 'Nytt' }, lessonIds });
    const withLessons = (f: Record<string, string>, ids: string[]) => {
      const d = form(f);
      for (const id of ids) d.append('lessonIds', id);
      return d;
    };
    beforeEach(() => {
      reply = { ok: true, body: { courseId: ID, title, description, state: 'draft', premium: true, chapters: [one, two], lessons: [], updatedAt: 'T1' } };
    });

    it('adds one at its place, moves the ticked lessons there and sends every other field back unchanged', async () => {
      await expect(cmsAction(withLessons(fields, [L2]))).rejects.toThrow('redirect:/content?done=chapterSaved&ref=corr-1');
      expect(calls[1]).toEqual({
        path: `/cms/courses/${ID}`,
        init: { method: 'PUT', body: { title, description, premium: true, chapters: [saved([L2]), { ...one, lessonIds: [L1] }, two], expectedUpdatedAt: 'T1' } },
        params: { courseId: ID },
      });
    });

    it('replaces the edited one and moves it', async () => {
      await expect(cmsAction(withLessons({ ...fields, chapterIndex: '0', place: '2' }, [L1]))).rejects.toThrow('done=chapterSaved');
      expect((calls[1]?.init.body as { chapters: unknown }).chapters).toEqual([two, saved([L1])]);
    });

    it('writes nothing when a field is invalid', async () => {
      for (const bad of [{ titleSv: ' ' }, { place: '0' }, { chapterIndex: '-1' }, { lessonIds: 'x' }]) {
        await expect(cmsAction(form({ ...fields, ...bad }))).rejects.toThrow('error=VALIDATION_FAILED');
      }
      expect(calls).toEqual([]);
    });
  });

  it('says the course changed when content refuses a course, chapter or lesson made from an older one', async () => {
    const course = { courseId: ID, title: { en: 'a', sv: 'b' }, state: 'draft', premium: false, chapters: [], lessons: [], updatedAt: 'T2' };
    const fields = { courseId: ID, updatedAt: 'T1', titleEn: 'a', titleSv: 'b' };
    for (const own of [{ action: 'editCourse' }, { action: 'chapter', place: '1' }]) {
      replies = [{ ok: true, body: course }, { ok: false, status: 409, code: 'CONFLICT' }];
      await expect(cmsAction(form({ ...fields, ...own }))).rejects.toThrow('redirect:/content?error=COURSE_CHANGED&ref=corr-1');
      expect(calls.at(-1)?.init.body).toMatchObject({ expectedUpdatedAt: 'T1' });
    }
    replies = [{ ok: false, status: 409, code: 'CONFLICT' }];
    await expect(cmsAction(form({ ...fields, action: 'lesson', chapterIndex: '0' }))).rejects.toThrow('redirect:/content?error=COURSE_CHANGED&ref=corr-1');
  });

  it('renames and moves a lesson, sending its place from 0, and returns to it with a refusal', async () => {
    const fields = { action: 'editLesson', courseId: ID, lessonId: ID, titleEn: ' Limits ', titleSv: 'Gränsvärden', shownPlace: '2', place: '3' };
    await expect(cmsAction(form(fields))).rejects.toThrow(`redirect:/content/items/${ID}?done=lessonSaved&ref=corr-1`);
    expect(calls).toEqual([
      { path: `/cms/courses/${ID}/lessons/${ID}`, init: { method: 'PUT', body: { title: { en: 'Limits', sv: 'Gränsvärden' }, position: 2 } }, params: { courseId: ID, lessonId: ID } },
    ]);
    await expect(cmsAction(form({ ...fields, place: '2' }))).rejects.toThrow('done=lessonSaved');
    expect(calls.pop()?.init.body).toEqual({ title: { en: 'Limits', sv: 'Gränsvärden' } });
    reply = { ok: false, status: 404, code: 'NOT_FOUND' };
    await expect(cmsAction(form(fields))).rejects.toThrow(`redirect:/content/items/${ID}?error=NOT_FOUND&ref=corr-1`);
    for (const bad of [{ place: '0' }, { place: '' }, { titleEn: '' }]) await expect(cmsAction(form({ ...fields, ...bad }))).rejects.toThrow('error=VALIDATION_FAILED');
    expect(calls).toHaveLength(2);
  });

  it('creates a lesson in a chapter and opens it in the editor', async () => {
    reply = { ok: true, body: { itemId: ID } };
    await expect(cmsAction(form({ action: 'lesson', courseId: ID, chapterIndex: '1', updatedAt: 'T1', titleEn: ' Limits ', titleSv: 'Gränsvärden' }))).rejects.toThrow(
      `redirect:/content/items/${ID}?done=lesson&ref=corr-1`,
    );
    expect(calls[0]).toEqual({ path: `/cms/courses/${ID}/lessons`, init: { method: 'POST', body: { title: { en: 'Limits', sv: 'Gränsvärden' }, chapterIndex: 1, expectedUpdatedAt: 'T1' } }, params: { courseId: ID } });
  });
});

describe('saveDraft', () => {
  const fields = { itemId: ID, locale: 'sv', body: 'Låt $x^2$', widgets: '[{"type":"graph"}]', tutorMode: 'hint', changeNote: ' first ' };

  it('saves a new draft and opens it', async () => {
    reply = { ok: true, body: { version: 4 } };
    await expect(saveDraft({}, form(fields))).rejects.toThrow(`redirect:/content/items/${ID}?from=4&done=saved&ref=corr-1`);
    expect(calls[0]?.init.body).toEqual({ locale: 'sv', body: 'Låt $x^2$', widgets: [{ type: 'graph' }], tutorMode: 'hint', changeNote: 'first' });
  });

  it('returns the route error instead of redirecting, so the editor keeps the text', async () => {
    reply = { ok: false, status: 400, code: 'VALIDATION_FAILED' };
    await expect(saveDraft({}, form({ ...fields, widgets: '', tutorMode: '' }))).resolves.toEqual({ error: 'VALIDATION_FAILED', ref: 'corr-1' });
    expect(calls[0]?.init.body).toEqual({ locale: 'sv', body: 'Låt $x^2$', changeNote: 'first' });
  });

  it('passes on which fields the route refused and why, and how much a lesson is too long', async () => {
    const errors = [{ path: 'body', message: 'Raw HTML is not allowed; use Markdown or a widget' }];
    reply = { ok: false, status: 400, code: 'VALIDATION_FAILED', extra: { errors, tooLongBy: 12 } };
    await expect(saveDraft({}, form(fields))).resolves.toEqual({ error: 'VALIDATION_FAILED', ref: 'corr-1', errors, tooLongBy: 12 });
  });

  it.each([{ widgets: '{"type":"graph"}' }, { widgets: '[1]' }, { locale: 'de' }, { tutorMode: 'max' }, { itemId: 'nope' }])(
    'refuses %o by field name without calling the route',
    async (bad) => {
      await expect(saveDraft({}, form({ ...fields, ...bad }))).resolves.toEqual({ error: 'VALIDATION_FAILED', errors: [{ path: Object.keys(bad)[0] }] });
      expect(calls).toEqual([]);
    },
  );
});

describe('topics', () => {
  const COURSE = '01JTESTCMSC0VRSE0000000001';
  const fields = { action: 'topic', courseId: COURSE, titleEn: ' Limits ', titleSv: 'Gränsvärden' };
  const body = { title: { en: 'Limits', sv: 'Gränsvärden' } };

  /** What is sent when the course has `saved` links by now. */
  const sent = async (saved: string[], extra: Record<string, string | string[]>) => {
    calls.length = 0;
    reply = { ok: true, body: { topics: [{ topicId: ID, title: body.title, buildsOn: saved }] } };
    await expect(cmsAction(form({ ...fields, topicId: ID, ...extra }))).rejects.toThrow(`redirect:/content?done=topicSaved&topic=${ID}&ref=corr-1`);
    return (calls.at(-1)?.init.body as { buildsOn?: unknown }).buildsOn;
  };

  it('sends a name only where this author changed it, else the one that is saved now', async () => {
    const shown = { titleEn: 'Limts', titleSv: 'Gränser', shownTitleEn: 'Limts', shownTitleSv: 'Gräns' };
    await sent([], { ...shown, shownBuildsOn: '', buildsOn: OTHER });
    expect(calls.at(-1)?.init.body).toEqual({ title: { en: 'Limits', sv: 'Gränser' }, buildsOn: [OTHER] });
  });

  it('returns to the same page of the course list, also after a refusal', async () => {
    const paged = { ...fields, cursor: 'a+b&c', topicId: ID };
    reply = { ok: true, body: { topics: [] } };
    await expect(cmsAction(form(paged))).rejects.toThrow(`done=topicSaved&cursor=a%2Bb%26c&topic=${ID}&ref=corr-1`);
    await expect(cmsAction(form({ ...paged, topicId: '' }))).rejects.toThrow('done=topicSaved&cursor=a%2Bb%26c&ref=corr-1');
    reply = { ok: false, status: 409, code: 'CONFLICT' };
    await expect(cmsAction(form(paged))).rejects.toThrow(`error=CONFLICT&cursor=a%2Bb%26c&topic=${ID}&ref=corr-1`);
  });

  it('sends the earlier topics only when they changed, and an empty list when all are unticked', async () => {
    expect(await sent([], { shownBuildsOn: '', buildsOn: [OTHER, COURSE] })).toEqual([OTHER, COURSE]);
    expect(calls).toHaveLength(2);
    expect(await sent([OTHER], { shownBuildsOn: OTHER })).toEqual([]);
    expect(await sent([OTHER], { shownBuildsOn: `${OTHER} ${COURSE}`, buildsOn: [OTHER, COURSE] })).toBeUndefined();
    expect(await sent([OTHER], {})).toBeUndefined();
    expect(calls).toHaveLength(2);
  });

  it('keeps the links that another author saved since the form was opened', async () => {
    expect(await sent([OTHER], { shownBuildsOn: '', buildsOn: COURSE })).toEqual([OTHER, COURSE]);
    expect(await sent([OTHER, COURSE], { shownBuildsOn: OTHER })).toEqual([COURSE]);
    expect(await sent([], { shownBuildsOn: OTHER, buildsOn: [OTHER, COURSE] })).toEqual([COURSE]);
    expect(await sent([COURSE], { shownBuildsOn: '', buildsOn: COURSE })).toEqual([COURSE]);
  });

  it('says that the links were the reason, and opens the topic again', async () => {
    const saving = { ...fields, topicId: ID, shownBuildsOn: '', buildsOn: OTHER };
    const read = { ok: true, body: { topics: [] } };
    replies = [read, { ok: false, status: 400, code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'buildsOn', message: 'x' }] } }];
    await expect(cmsAction(form(saving))).rejects.toThrow(`redirect:/content?error=TOPIC_LINKS&topic=${ID}&ref=corr-1`);
    replies = [read, { ok: false, status: 400, code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'title.en', message: 'x' }] } }];
    await expect(cmsAction(form(saving))).rejects.toThrow(`error=VALIDATION_FAILED&topic=${ID}`);
    calls.length = 0;
    replies = [{ ok: false, status: 503, code: 'DEPENDENCY_UNAVAILABLE' }];
    await expect(cmsAction(form(saving))).rejects.toThrow(`error=DEPENDENCY_UNAVAILABLE&topic=${ID}`);
    expect(calls).toHaveLength(1);
  });

  describe('and the sections of books', () => {
    const [SPAN, EIGEN] = ['austin-linear-algebra/sec-span', 'austin-linear-algebra/sec-eigen-intro'];
    const section = (key: string, title: string) => ({ bookId: key.split('/')[0], sectionId: key.split('/')[1], title });
    const span = section(SPAN, '2.3 The span of a set of vectors');
    const gone = section('austin-linear-algebra/sec-gone', '9.9 Gone');
    const saving = { ...fields, topicId: ID, shownBookSections: '' };
    /** What is sent when the topic has `saved` sections by now. */
    const sentBooks = async (saved: object[], shown: string, now: string[]) => {
      reply = { ok: true, body: { topics: [{ topicId: ID, title: body.title, bookSections: saved }] } };
      await expect(cmsAction(form({ ...saving, shownBookSections: shown, bookSection: now }))).rejects.toThrow('done=topicSaved');
      return (calls.at(-1)?.init.body as { bookSections?: unknown }).bookSections;
    };

    it('sends a new one with its title in the book, and nothing when they did not change', async () => {
      expect(await sentBooks([], '', [SPAN])).toEqual([span]);
      expect(await sentBooks([span], SPAN, [SPAN])).toBeUndefined();
      expect(await sentBooks([span], SPAN, [])).toEqual([]);
    });

    it('keeps what another author saved meanwhile, and one that is gone from its book until it is removed', async () => {
      expect(await sentBooks([span, gone], 'austin-linear-algebra/sec-gone', ['austin-linear-algebra/sec-gone', EIGEN])).toMatchObject([span, gone, { title: '4.1 An introduction to eigenvalues and eigenvectors' }]);
      expect(await sentBooks([span, gone], `${SPAN} austin-linear-algebra/sec-gone`, [SPAN])).toEqual([span]);
      expect(await sentBooks([span], '', [SPAN])).toEqual([span]);
    });

    it('saves a new order, unless another author has changed the list', async () => {
      const eigen = section(EIGEN, '4.1 An introduction to eigenvalues and eigenvectors');
      expect(await sentBooks([span, eigen], `${SPAN} ${EIGEN}`, [EIGEN, SPAN])).toEqual([eigen, span]);
      expect(await sentBooks([gone, span, eigen], `${SPAN} ${EIGEN}`, [EIGEN, SPAN])).toEqual([gone, span, eigen]);
    });

    it('saves nothing when a new one is in no book, and says when there are too many', async () => {
      reply = { ok: true, body: { topics: [] } };
      for (const bookSection of ['austin-linear-algebra/sec-gone', 'x']) await expect(cmsAction(form({ ...saving, bookSection }))).rejects.toThrow('error=VALIDATION_FAILED');
      expect(calls.every((c) => c.init.method === undefined)).toBe(true);
      replies = [reply, { ok: false, status: 400, code: 'VALIDATION_FAILED', extra: { errors: [{ path: 'bookSections', message: 'x' }] } }];
      await expect(cmsAction(form({ ...saving, bookSection: SPAN }))).rejects.toThrow(`error=TOPIC_BOOKS&topic=${ID}`);
    });
  });

  it('creates a topic, and renames the one it names', async () => {
    reply = { ok: true, body: { topics: [] } };
    await expect(cmsAction(form(fields))).rejects.toThrow('redirect:/content?done=topicSaved&ref=corr-1');
    await expect(cmsAction(form({ ...fields, topicId: ID }))).rejects.toThrow('done=topicSaved');
    expect(calls).toEqual([
      { path: `/cms/courses/${COURSE}/topics`, init: { method: 'POST', body }, params: { courseId: COURSE } },
      { path: `/cms/courses/${COURSE}`, init: {}, params: { courseId: COURSE } },
      { path: `/cms/courses/${COURSE}/topics/${ID}`, init: { method: 'PUT', body }, params: { courseId: COURSE, topicId: ID } },
    ]);
  });

  it('refuses a malformed ID before the route, and passes the route error on', async () => {
    await expect(cmsAction(form({ ...fields, courseId: 'x' }))).rejects.toThrow('error=VALIDATION_FAILED');
    await expect(cmsAction(form({ ...fields, topicId: '../x' }))).rejects.toThrow('error=VALIDATION_FAILED');
    await expect(cmsAction(form({ ...fields, topicId: ID, shownBuildsOn: '', buildsOn: '../x' }))).rejects.toThrow('error=VALIDATION_FAILED');
    expect(calls).toEqual([]);
    reply = { ok: false, status: 404, code: 'NOT_FOUND' };
    await expect(cmsAction(form(fields))).rejects.toThrow('error=NOT_FOUND');
  });
});

describe('saveQuestion', () => {
  const COURSE = '01JTESTCMSC0VRSE0000000001';
  const fields = {
    type: 'numeric', stemEn: ' 2+2? ', stemSv: '2+2?', answerKey: '4', tolerance: '0.5', units: '', symbolicForm: '', rubric: '',
    solutionEn: 'Add: $2+2=4$', solutionSv: 'Addera: $2+2=4$', hintEn1: '', levelShown: '1', ruleShown: '1',
  };
  const written = { type: 'numeric', stem: { en: '2+2?', sv: '2+2?' }, answerKey: 4, solution: { en: 'Add: $2+2=4$', sv: 'Addera: $2+2=4$' }, tolerance: 0.5 };

  it('creates an exam question under a course with its topics, then opens it in the editor', async () => {
    reply = { ok: true, body: { questionId: ID, version: 1 } };
    await expect(saveQuestion({}, form({ ...fields, courseId: COURSE, topicIds: [ID, OTHER], premium: 'true' }))).rejects.toThrow(
      `redirect:/content/questions?edit=${ID}&done=question&ref=corr-1`,
    );
    expect(calls[0]).toEqual({
      path: `/cms/courses/${COURSE}/exam-questions`,
      init: { method: 'POST', body: { ...written, topicIds: [ID, OTHER], premium: true } },
      params: { courseId: COURSE },
    });
  });

  it('creates an exercise of a lesson, leaving empty topics to the lesson, and moves one with a position', async () => {
    reply = { ok: true, body: { questionId: ID, version: 1 } };
    const LESSON = '01JTESTCMS1ESS0N000000000A';
    await expect(saveQuestion({}, form({ ...fields, courseId: COURSE, lessonId: LESSON, position: '2' }))).rejects.toThrow('done=question');
    expect(calls[0]).toEqual({ path: `/cms/courses/${COURSE}/exercises`, init: { method: 'POST', body: { ...written, lessonId: LESSON, position: 2 } }, params: { courseId: COURSE } });
    await expect(saveQuestion({}, form({ ...fields, questionId: ID, lessonId: LESSON, position: '0' }))).rejects.toThrow('done=question');
    expect(calls[1]?.init.body).toEqual({ ...written, lessonId: LESSON, position: 0 });
  });

  it('sends the level of an exercise, and nothing for an empty or unknown one', async () => {
    reply = { ok: true, body: { questionId: ID, version: 1 } };
    const sent = async (difficulty: string) => {
      calls.length = 0;
      await expect(saveQuestion({}, form({ ...fields, questionId: ID, difficulty }))).rejects.toThrow('done=question');
      return (calls[0]?.init.body as { difficulty?: unknown }).difficulty;
    };
    expect(await sent('hard')).toBe('hard');
    expect(await sent('')).toBeUndefined();
    expect(await sent('extreme')).toBeUndefined();
  });

  it('saves nothing from a page without the level or the rule, which would erase them', async () => {
    const { levelShown: _, ...noLevel } = fields;
    const { ruleShown: __, ...noRule } = fields;
    for (const old of [noLevel, noRule]) await expect(saveQuestion({}, form({ ...old, questionId: ID }))).resolves.toMatchObject({ error: 'PAGE_OUTDATED' });
    expect(calls).toEqual([]);
  });

  it('saves nothing from a page without the fields for hints', async () => {
    const { hintEn1: _, ...old } = fields;
    await expect(saveQuestion({}, form({ ...old, questionId: ID }))).resolves.toEqual({ error: 'PAGE_OUTDATED', errors: [{ path: expect.stringMatching(/^This page is from before an update.*reload the page/) }] });
    expect(calls).toEqual([]);
  });

  it('sends the hints in both languages, leaves out the empty ones at the end, and names the field of a refused one', async () => {
    reply = { ok: true, body: { questionId: ID } };
    const sent = async (extra: Record<string, string>) => {
      calls.length = 0;
      await expect(saveQuestion({}, form({ ...fields, questionId: ID, ...extra }))).rejects.toThrow('done=question');
      return (calls[0]?.init.body as { hints?: unknown }).hints;
    };
    expect(await sent({ hintEn1: ' Add. ', hintSv1: 'Addera.', hintEn2: ' ' })).toEqual([{ en: 'Add.', sv: 'Addera.' }]);
    expect(await sent({ hintEn1: '', hintSv1: ' ' })).toBeUndefined();
    // The route refuses these, at the place of the field in the form.
    expect(await sent({ hintEn2: 'Only here' })).toEqual([{ en: '', sv: '' }, { en: 'Only here', sv: '' }]);
    const m = await cmsMessages();
    for (const path of ['hints.1.sv', 'hints[1].sv']) expect([fieldName(m, path), formField({ path })]).toEqual(['Hint 2 (Swedish)', 'hintSv2']);
  });

  it('sends the answer rule and the typical errors, and none when their fields are empty', async () => {
    reply = { ok: true, body: { questionId: ID } };
    const sent = async (extra: Record<string, string>) => {
      calls.length = 0;
      await expect(saveQuestion({}, form({ ...fields, questionId: ID, tolerance: '', ...extra }))).rejects.toThrow('done=question');
      const { answerKey, answerRule, typicalErrors } = calls[0]?.init.body as Record<string, unknown>;
      return { answerKey, answerRule, typicalErrors };
    };
    const text = { typicalEn1: ' Look at $2$. ', typicalSv1: 'Se på $2$.' };
    const feedback = { en: 'Look at $2$.', sv: 'Se på $2$.' };
    expect(await sent({ typical1: ' ' })).toEqual({ answerKey: 4 });
    expect(await sent({ typical1: ' 5 ', ...text })).toEqual({ answerKey: 4, typicalErrors: [{ answer: 5, feedback }] });
    expect(await sent({ type: 'symbolic', answerKey: '1;2|3;4', rule: 'matrix', typical1: '1;3|2;4', ...text })).toEqual({ answerKey: '1;2|3;4', answerRule: { kind: 'matrix' }, typicalErrors: [{ answer: '1;3|2;4', feedback }] });
    expect(await sent({ type: 'symbolic', answerKey: 'x^2+C', rule: 'antiderivative', ruleVariable: 'x' })).toEqual({ answerKey: 'x^2+C', answerRule: { kind: 'antiderivative', variable: 'x' } });
    expect(await sent({ type: 'mc', answerKey: '["a"]', options: 'a\nb', typical1: 'b', ...text })).toEqual({ answerKey: ['a'], typicalErrors: [{ answer: 'b', feedback }] });
  });

  it('counts a line break as the form does, so that a text as long as it allows is saved', async () => {
    reply = { ok: true, body: { questionId: ID } };
    const typed = `${'x'.repeat(249)}\r\n${'x'.repeat(250)}`;
    await expect(saveQuestion({}, form({ ...fields, questionId: ID, typical1: '5', typicalEn1: typed, typicalSv1: typed }))).rejects.toThrow('done=question');
    const [error] = (calls[0]?.init.body as { typicalErrors: { feedback: { en: string } }[] }).typicalErrors;
    expect(error?.feedback.en).toBe(typed.replace('\r', ''));
    expect(error?.feedback.en).toHaveLength(500);
  });

  it('names the field and the reason, in the language of the console, of a faulty rule, key or typical error', async () => {
    const refused = async (extra: Record<string, string>) => {
      const { errors } = await saveQuestion({}, form({ ...fields, questionId: ID, tolerance: '', type: 'symbolic', ...extra }));
      return errors?.map((e) => [e.field, e.path]);
    };
    expect(await refused({ answerKey: 'x', rule: 'antiderivative' })).toEqual([['rule', expect.stringMatching(/^Answer rule: Write the answer rule as/)]]);
    expect(await refused({ answerKey: '1;2|3', rule: 'matrix' })).toEqual([['answerKey', expect.stringMatching(/^Answer key: Write a matrix as 1;2\|3;4/)]]);
    expect(await refused({ answerKey: 'xy;1', rule: 'matrix' })).toEqual([['answerKey', expect.stringMatching(/^Answer key: .*xy/)]]);
    expect(await refused({ answerKey: '1|2', rule: 'basis', typical1: '1|2', typical2: '2|a' })).toEqual([
      ['typical1', expect.stringMatching(/^Typical error 1: This is the answer key/)],
      ['typical2', expect.stringMatching(/^Typical error 2: In a basis, every cell is a number. "a"/)],
    ]);
    expect(await refused({ type: 'numeric', typical1: '5 m' })).toEqual([['typical1', expect.stringContaining('not "5 m"')]]);
    expect(calls).toEqual([]);
    const m = await cmsMessages();
    expect([fieldName(m, 'typicalErrors[1].feedback.sv'), formField({ path: 'typicalErrors[1].feedback.sv' })]).toEqual(['Typical error 2 (Swedish)', 'typicalSv2']);
  });

  it('sends the ticked topics when editing, an empty list when all are unticked, and none when they were not shown', async () => {
    reply = { ok: true, body: { questionId: ID } };
    const topicsOf = async (extra: Record<string, string>) => {
      calls.length = 0;
      await expect(saveQuestion({}, form({ ...fields, questionId: ID, ...extra }))).rejects.toThrow('done=question');
      return (calls[0]?.init.body as { topicIds?: unknown }).topicIds;
    };
    expect(await topicsOf({ topicPicker: '1', topicIds: OTHER })).toEqual([OTHER]);
    expect(await topicsOf({ topicPicker: '1' })).toEqual([]);
    expect(await topicsOf({})).toBeUndefined();
    calls.length = 0;
    await expect(saveQuestion({}, form({ ...fields, questionId: ID, topicPicker: '1', topicIds: 'limits' }))).resolves.toEqual({ error: 'VALIDATION_FAILED', errors: [{ path: 'topicIds' }] });
    expect(calls).toEqual([]);
  });

  it('saves the next version of a question, sending a non-JSON key as text and the rubric as JSON', async () => {
    reply = { ok: true, body: { questionId: ID, version: 2 } };
    await expect(saveQuestion({}, form({ ...fields, type: 'symbolic', answerKey: 'x^2', tolerance: '', rubric: '[{"step":"s","maxPoints":1}]', questionId: ID }))).rejects.toThrow('done=question');
    expect(calls[0]).toEqual({
      path: `/cms/question-bank/${ID}`,
      init: { method: 'PUT', body: { type: 'symbolic', stem: written.stem, answerKey: 'x^2', solution: written.solution, rubric: [{ step: 's', maxPoints: 1 }] } },
      params: { questionId: ID },
    });
  });

  it('sends mc options one per line, trimmed and without blank lines, and no options for other types', async () => {
    reply = { ok: true, body: { questionId: ID } };
    await expect(saveQuestion({}, form({ ...fields, type: 'mc', answerKey: '["$0$"]', options: ' $0$ \n\n$1$\n', questionId: ID }))).rejects.toThrow('done=question');
    expect(calls[0]?.init.body).toMatchObject({ type: 'mc', answerKey: ['$0$'], options: ['$0$', '$1$'] });
    await expect(saveQuestion({}, form({ ...fields, options: 'a\nb', questionId: ID }))).rejects.toThrow('done=question');
    expect(calls[1]?.init.body).not.toHaveProperty('options');
  });

  it('keeps a symbolic key that looks like a number as text', async () => {
    reply = { ok: true, body: { questionId: ID } };
    await expect(saveQuestion({}, form({ ...fields, type: 'symbolic', answerKey: '42', tolerance: '', questionId: ID }))).rejects.toThrow('done=question');
    expect((calls[0]?.init.body as { answerKey: unknown }).answerKey).toBe('42');
  });

  describe('with random numbers', () => {
    const random = { ...fields, stemEn: 'Compute {{a}} times {{b}}.', stemSv: 'Beräkna {{a}} gånger {{b}}.', answerKey: 'a*b', tolerance: '', solutionEn: 'It is {{a*b}}.', solutionSv: 'Det är {{a*b}}.', variables: 'a = 2 to 9\nb = -5 to 5 step 0.5 not 0, 1', questionId: ID };
    const variables = [{ name: 'a', min: 2, max: 9, step: 1 }, { name: 'b', min: -5, max: 5, step: 0.5, exclude: [0, 1] }];
    const symbolic = { ...random, type: 'symbolic', answerKey: 'a*x + b' };
    const sent = async (over: Record<string, string>) => {
      reply = { ok: true, body: { questionId: ID } };
      await expect(saveQuestion({}, form({ ...random, ...over }))).rejects.toThrow('done=question');
      return calls.pop()?.init.body as Record<string, unknown>;
    };

    it('sends them with the key as an expression, for a numeric and a symbolic question', async () => {
      expect(await sent({})).toMatchObject({ type: 'numeric', answerKey: 'a*b', variables });
      expect(await sent({ answerKey: '4' })).toMatchObject({ answerKey: '4', variables });
      expect(await sent(symbolic)).toMatchObject({ type: 'symbolic', answerKey: 'a*x + b', variables });
    });

    it('refuses a key that can be read in two ways, for both types, and in the symbolic form', async () => {
      for (const over of [{ answerKey: 'a*b^1/2', symbolicForm: '' }, { ...symbolic, answerKey: 'a*x^1/2' }, { ...symbolic, symbolicForm: 'a*x^1/2' }]) {
        const { error, errors } = await saveQuestion({}, form({ ...random, ...over }));
        expect(error).toBe('VALIDATION_FAILED');
        expect(errors).toEqual([{ path: expect.stringMatching(/: The grader can misread "[bx]\^1\/2"/) as string, field: over.symbolicForm ? 'symbolicForm' : 'answerKey' }]);
      }
      expect(calls).toEqual([]);
      expect(await sent({ answerKey: 'speed*2', variables: 'speed = 2 to 9' })).toMatchObject({ answerKey: 'speed*2' });
    });

    it('sends none when the field is emptied, and none for a type without the field', async () => {
      const plain = await sent({ variables: ' \n', answerKey: '4' });
      expect(plain).not.toHaveProperty('variables');
      expect(plain['answerKey']).toBe(4);
      expect(await sent({ type: 'tf', answerKey: 'true' })).not.toHaveProperty('variables');
    });

    it.each([
      ['en', 'Random numbers: Line 2, "b = 1 till 3", cannot be read. Write for example "a = 2 to 9"'],
      ['sv', 'Slumptal: Rad 2, "b = 1 till 3", går inte att läsa. Skriv till exempel ”a = 2 to 9”'],
    ])('refuses a line that cannot be read, by its number and at its field (%s)', async (lang, text) => {
      locale = lang;
      for (const intent of ['', 'examples']) {
        const state = await saveQuestion({}, form({ ...random, variables: 'a = 2 to 9\nb = 1 till 3', intent }));
        expect(state).toMatchObject({ error: intent === '' ? 'VALIDATION_FAILED' : 'EXAMPLES_REFUSED', errors: [{ path: expect.stringContaining(text) as string, field: 'variables' }] });
        expect(state.examples).toBeUndefined();
      }
      expect(calls).toEqual([]);
    });

    it.each([['en', 'Random numbers (b)', 'Solution (Swedish)'], ['sv', 'Slumptal (b)', 'Lösning (svenska)']])(
      'names the field of a refused definition (%s)',
      async (lang, number, solution) => {
        locale = lang;
        const m = await cmsMessages();
        const errors = [{ path: 'variables.1.step', message: 'step must be above 0' }, { path: 'solution.sv', message: 'Unknown name "c"' }];
        replies = [{ ok: false, status: 400, code: 'VALIDATION_FAILED', extra: { errors } }];
        const refused = await saveQuestion({}, form(random));
        expect(refused.errors).toEqual([{ path: number, field: 'variables', message: 'step must be above 0' }, errors[1]]);
        expect(fieldName(m, refused.errors?.[1]?.path ?? '')).toBe(solution);
        expect(refused.errors?.map(formField)).toEqual(['variables', 'solutionSv']);
      },
    );

    it('shows three draws in both languages without saving, also before the question exists', async () => {
      const show = (over: Record<string, string>) => saveQuestion({}, form({ ...random, intent: 'examples', questionId: '', ...over }));
      const { examples, ...rest } = await show({ courseId: COURSE });
      expect(rest).toEqual({});
      expect(examples).toHaveLength(3);
      expect(JSON.stringify(examples)).not.toContain('{{');
      const [first] = examples ?? [];
      expect(first?.stem.sv).toMatch(/^Beräkna \d gånger [\d(-]/);
      expect(first?.solution?.en).toMatch(/^It is /);
      expect((await show(symbolic)).examples?.[0]?.answer.en).toMatch(/^\(\d\)\*x/);
      expect(calls).toEqual([]);
    });

    it('shows the refusals of a definition instead of examples, and asks for a number when there is none', async () => {
      const show = async (over: Record<string, string>) => {
        const state = await saveQuestion({}, form({ ...random, intent: 'examples', ...over }));
        expect(state.error).toBe('EXAMPLES_REFUSED');
        expect(state.examples).toBeUndefined();
        return state.errors ?? [];
      };
      expect(await show({ solutionSv: 'Det är {{c}}.' })).toEqual([{ path: 'solution.sv', message: 'Unknown name "c"' }]);
      expect(await show({ variables: 'a = 2 to 9\nb = 5 to 1' })).toContainEqual({ path: 'Random numbers (b)', field: 'variables', message: expect.stringContaining('max at least min') as string });
      expect(await show({ answerKey: '2a' })).toContainEqual({ path: 'answerKey', message: 'Expected an operator before "a"' });
      const none = { path: 'Random numbers: Write at least one random number, such as "a = 2 to 9".', field: 'variables' };
      expect(await show({ variables: '', stemEn: 'Compute 4.', stemSv: 'Beräkna 4.' })).toEqual([none]);
      const left = await show({ variables: '' });
      expect(left).toMatchObject([none, { path: 'stem.en', placeholder: '{{a}}' }, { path: 'stem.sv', placeholder: '{{a}}' }]);
      expect(left.map(formField)).toEqual(['variables', 'stemEn', 'stemSv']);
      expect((await show({ variables: 'a = 1 to 2\n'.repeat(500) })).length).toBeLessThanOrEqual(20);
      expect(calls).toEqual([]);
    });
  });

  describe('a symbolic question', () => {
    const symbolic = { ...fields, type: 'symbolic', answerKey: 'x^2', tolerance: '', questionId: ID };
    const refusals = async (over: Record<string, string>) => {
      const state = await saveQuestion({}, form({ ...symbolic, ...over }));
      expect(state.error).toBe('VALIDATION_FAILED');
      expect(calls).toEqual([]);
      const m = await cmsMessages();
      return (state.errors ?? []).map((e) => fieldName(m, e.path));
    };

    it('is refused with a tolerance, also 0, or units, naming each field in the console language', async () => {
      expect(await refusals({ tolerance: '0' })).toEqual(['"Tolerance" does not apply to a question of type symbolic. Leave it empty.']);
      locale = 'sv';
      expect(await refusals({ tolerance: '0.1', units: 'm' })).toEqual([
        '"Tolerans" gäller inte för en fråga av typen symbolic. Lämna fältet tomt.',
        '"Enheter" gäller inte för en fråga av typen symbolic. Lämna fältet tomt.',
      ]);
    });

    it.each([
      [{ answerKey: 'xy' }, 'Answer key: The grader cannot read "xy".'],
      [{ answerKey: 'x+1)' }, 'Answer key: The grader cannot read ")".'],
      [{ answerKey: '1/2x' }, 'Answer key: The grader can misread "1/2x".'],
      [{ answerKey: '10 000' }, 'Answer key: The grader reads "10 000" as two numbers to multiply.'],
      [{ symbolicForm: 'e^2x' }, 'Symbolic form: The grader can misread "e^2x".'],
    ])('is refused with the key %o, saying what to correct', async (over, text) => {
      expect(await refusals(over)).toEqual([expect.stringContaining(text)]);
    });

    it('is saved when the grader can read the symbolic form, whatever the answer key says', async () => {
      await expect(saveQuestion({}, form({ ...symbolic, answerKey: 'x squared', symbolicForm: 'x^2' }))).rejects.toThrow('done=question');
      expect(calls[0]?.init.body).toMatchObject({ answerKey: 'x squared', symbolicForm: 'x^2' });
    });

    it('is the only type that is checked: a numeric one keeps its tolerance and units', async () => {
      await expect(saveQuestion({}, form({ ...fields, units: 'm/s', questionId: ID }))).rejects.toThrow('done=question');
      expect(calls[0]?.init.body).toMatchObject({ type: 'numeric', tolerance: 0.5, units: 'm/s' });
    });
  });

  it('returns the route error, so the editor keeps the text', async () => {
    reply = { ok: false, status: 400, code: 'VALIDATION_FAILED' };
    await expect(saveQuestion({}, form({ ...fields, questionId: ID }))).resolves.toEqual({ error: 'VALIDATION_FAILED', ref: 'corr-1' });
  });

  it.each([
    [{ questionId: '../x' }, 'questionId'],
    [{ courseId: 'x' }, 'questionId'],
    [{ questionId: ID, courseId: COURSE }, 'questionId'],
    [{}, 'questionId'],
    [{ questionId: ID, answerKey: ' ' }, 'answerKey'],
    [{ questionId: ID, rubric: '[' }, 'rubric'],
    [{ questionId: ID, tolerance: 'abc' }, 'tolerance'],
    [{ questionId: ID, lessonId: 'x' }, 'lessonId'],
    [{ questionId: ID, position: '-1' }, 'position'],
  ])('refuses %o by field name without calling the route', async (bad, path) => {
    await expect(saveQuestion({}, form({ ...fields, ...bad }))).resolves.toEqual({ error: 'VALIDATION_FAILED', errors: [{ path }] });
    expect(calls).toEqual([]);
  });
});

describe('attachItem', () => {
  const LESSON = '01JTESTCMS1ESS0N000000000A';
  it('backs an exercise of a lesson or an exam question with the question, then opens the new item', async () => {
    reply = { ok: true, body: { itemId: ID } };
    await expect(attachItem(form({ questionId: ID, itemType: 'exercise', lessonId: ` ${LESSON} ` }))).rejects.toThrow(`redirect:/content/items/${ID}?done=attached&ref=corr-1`);
    await expect(attachItem(form({ questionId: ID, itemType: 'examQuestion' }))).rejects.toThrow('done=attached');
    expect(calls).toEqual([
      { path: `/cms/question-bank/${ID}/exercise`, init: { method: 'POST', body: { lessonId: LESSON } }, params: { questionId: ID } },
      { path: `/cms/question-bank/${ID}/exam-question`, init: { method: 'POST' }, params: { questionId: ID } },
    ]);
  });

  it('returns to the bank with the route error, and refuses bad IDs without calling the route', async () => {
    reply = { ok: false, status: 409, code: 'CONFLICT' };
    await expect(attachItem(form({ questionId: ID, itemType: 'examQuestion' }))).rejects.toThrow('redirect:/content/questions?error=CONFLICT&ref=corr-1');
    calls.length = 0;
    await expect(attachItem(form({ questionId: ID, itemType: 'exercise', lessonId: 'x' }))).rejects.toThrow('error=VALIDATION_FAILED');
    await expect(attachItem(form({ questionId: '../x', itemType: 'examQuestion' }))).rejects.toThrow('error=VALIDATION_FAILED');
    expect(calls).toEqual([]);
  });
});

describe('saveTemplate', () => {
  const COURSE = '01JTESTCMSC0VRSE0000000001';
  const fields = { courseId: COURSE, titleEn: ' Final ', titleSv: 'Slutprov', minutes: '90', questionCount: '12', passPercent: '70', premium: 'true' };
  const written = { title: { en: 'Final', sv: 'Slutprov' }, durationSec: 5400, questionCount: 12, passRatio: 0.7, premium: true };
  const withTypes = (f: Record<string, string | string[]>, types: string[]) => {
    const d = form(f);
    for (const t of types) d.append('types', t);
    return d;
  };

  it('creates a template in minutes and percent, sending seconds and a ratio, then lists the course', async () => {
    reply = { ok: true, body: { templateId: ID, version: 1 } };
    await expect(saveTemplate({}, withTypes({ ...fields, topicIds: [ID, OTHER] }, ['mc', 'numeric']))).rejects.toThrow(
      `redirect:/content/exam-templates?course=${COURSE}&done=template&ref=corr-1`,
    );
    expect(calls[0]).toEqual({
      path: `/cms/courses/${COURSE}/exam-templates`,
      init: { method: 'POST', body: { ...written, selection: { topicIds: [ID, OTHER], types: ['mc', 'numeric'] } } },
      params: { courseId: COURSE },
    });
  });

  it('saves the next version with a PUT of the whole template, without a selection when none is chosen', async () => {
    reply = { ok: true, body: { templateId: ID, version: 2 } };
    await expect(saveTemplate({}, form({ ...fields, templateId: ID, premium: '', minutes: '240', passPercent: '66.5' }))).rejects.toThrow('done=templateVersion');
    expect(calls[0]).toEqual({
      path: `/cms/exam-templates/${ID}`,
      init: { method: 'PUT', body: { ...written, durationSec: 14_400, passRatio: 0.665, premium: false } },
      params: { templateId: ID },
    });
  });

  it('returns the route error, so the form keeps what was typed', async () => {
    reply = { ok: false, status: 400, code: 'VALIDATION_FAILED' };
    await expect(saveTemplate({}, form(fields))).resolves.toEqual({ error: 'VALIDATION_FAILED', ref: 'corr-1' });
    reply = { ok: false, status: 404, code: 'NOT_FOUND' };
    await expect(saveTemplate({}, form(fields))).resolves.toEqual({ error: 'NOT_FOUND', ref: 'corr-1' });
  });

  it.each<[Record<string, string>, string]>([
    [{ courseId: 'x' }, 'courseId'],
    [{ templateId: '../x' }, 'templateId'],
    [{ minutes: '0' }, 'durationSec'],
    [{ minutes: '241' }, 'durationSec'],
    [{ minutes: '1.5' }, 'durationSec'],
    [{ minutes: '' }, 'durationSec'],
    [{ questionCount: '0' }, 'questionCount'],
    [{ questionCount: '101' }, 'questionCount'],
    [{ passPercent: '0' }, 'passRatio'],
    [{ passPercent: '100.5' }, 'passRatio'],
    [{ passPercent: 'abc' }, 'passRatio'],
    [{ passPercent: '' }, 'passRatio'],
  ])('refuses %o by field name without calling the route', async (bad, path) => {
    await expect(saveTemplate({}, form({ ...fields, ...bad }))).resolves.toEqual({ error: 'VALIDATION_FAILED', errors: [{ path }] });
    expect(calls).toEqual([]);
  });

  it('refuses an unknown question type without calling the route', async () => {
    await expect(saveTemplate({}, withTypes(fields, ['mc', 'essay']))).resolves.toEqual({ error: 'VALIDATION_FAILED', errors: [{ path: 'selection.types' }] });
    expect(calls).toEqual([]);
  });
});
