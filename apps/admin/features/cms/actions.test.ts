import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls: { path: string; init: { method?: string; body?: unknown }; params: unknown }[] = [];
const verified: string[] = [];
let codeAccepted = true;
let reply: { ok: boolean; body?: unknown; code?: string; status?: number; extra?: Record<string, unknown> } = { ok: true, body: {} };

vi.mock('../ops/admin-call', () => ({
  requireSection: async () => ({ admin: { adminId: 'A', groups: ['cms-reviewer'] }, title: 'Content' }),
  callAdmin: async (_h: unknown, path: string, init: { method?: string; body?: unknown }, args?: { params: Promise<unknown> }) => {
    calls.push({ path, init, params: await args?.params });
    return { ...reply, correlationId: 'corr-1' };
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
vi.mock('next/headers', () => ({ cookies: async () => ({}) }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
for (const route of [
  'assets/upload-url',
  'courses',
  'courses/[courseId]/lessons',
  'courses/[courseId]/exercises',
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
vi.doMock('../../app/api/admin/v1/cms/question-bank/[questionId]/route', () => ({ PUT: vi.fn() }));
vi.doMock('../../app/api/admin/v1/cms/courses/[courseId]/exam-questions/route', () => ({ POST: vi.fn() }));

const { attachItem, cmsAction, requestUpload, saveDraft, saveQuestion } = await import('./actions');
const ID = '01JTESTCMS00000000000000A1';
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

beforeEach(() => {
  calls.length = 0;
  verified.length = 0;
  codeAccepted = true;
  reply = { ok: true, body: {} };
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

  it('creates a lesson in a chapter and opens it in the editor', async () => {
    reply = { ok: true, body: { itemId: ID } };
    await expect(cmsAction(form({ action: 'lesson', courseId: ID, chapterIndex: '1', titleEn: ' Limits ', titleSv: 'Gränsvärden' }))).rejects.toThrow(
      `redirect:/content/items/${ID}?done=lesson&ref=corr-1`,
    );
    expect(calls[0]).toEqual({ path: `/cms/courses/${ID}/lessons`, init: { method: 'POST', body: { title: { en: 'Limits', sv: 'Gränsvärden' }, chapterIndex: 1 } }, params: { courseId: ID } });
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

  it.each([{ widgets: '{"type":"graph"}' }, { widgets: '[1]' }, { locale: 'de' }, { tutorMode: 'max' }, { itemId: 'nope' }])(
    'refuses %o without calling the route',
    async (bad) => {
      await expect(saveDraft({}, form({ ...fields, ...bad }))).resolves.toEqual({ error: 'VALIDATION_FAILED' });
      expect(calls).toEqual([]);
    },
  );
});

describe('requestUpload', () => {
  it('asks the route for a signed URL bound to type and size', async () => {
    reply = { ok: true, body: { uploadUrl: 'https://s.example/u', assetKey: 'cms/K.png', expiresAt: 'x' } };
    await expect(requestUpload('image/png', 1024)).resolves.toEqual({ ok: true, uploadUrl: 'https://s.example/u', assetKey: 'cms/K.png' });
    expect(calls[0]).toMatchObject({ path: '/cms/assets/upload-url', init: { method: 'POST', body: { contentType: 'image/png', sizeBytes: 1024 } }, params: {} });
  });

  it.each([
    ['text/html', 10],
    ['application/pdf', 10],
    ['image/png', 0],
    ['image/png', 10 * 1024 * 1024 + 1],
    ['image/png', 1.5],
  ])('refuses %s of %d bytes before calling the route', async (type, size) => {
    await expect(requestUpload(type, size)).resolves.toEqual({ ok: false, code: 'VALIDATION_FAILED' });
    expect(calls).toEqual([]);
  });

  it('passes the route error through', async () => {
    reply = { ok: false, status: 503, code: 'DEPENDENCY_UNAVAILABLE' };
    await expect(requestUpload('image/webp', 10)).resolves.toEqual({ ok: false, code: 'DEPENDENCY_UNAVAILABLE' });
  });
});

describe('saveQuestion', () => {
  const COURSE = '01JTESTCMSC0VRSE0000000001';
  const fields = {
    type: 'numeric', stemEn: ' 2+2? ', stemSv: '2+2?', answerKey: '4', tolerance: '0.5', units: '', symbolicForm: '', rubric: '',
    solutionEn: 'Add: $2+2=4$', solutionSv: 'Addera: $2+2=4$',
  };
  const written = { type: 'numeric', stem: { en: '2+2?', sv: '2+2?' }, answerKey: 4, solution: { en: 'Add: $2+2=4$', sv: 'Addera: $2+2=4$' }, tolerance: 0.5 };

  it('creates an exam question under a course with its topics, then opens it in the editor', async () => {
    reply = { ok: true, body: { questionId: ID, version: 1 } };
    await expect(saveQuestion({}, form({ ...fields, courseId: COURSE, topicIds: `${ID}, ${ID}`, premium: 'true' }))).rejects.toThrow(
      `redirect:/content/questions?edit=${ID}&done=question&ref=corr-1`,
    );
    expect(calls[0]).toEqual({
      path: `/cms/courses/${COURSE}/exam-questions`,
      init: { method: 'POST', body: { ...written, topicIds: [ID, ID], premium: true } },
      params: { courseId: COURSE },
    });
  });

  it('creates an exercise of a lesson, leaving empty topics to the lesson, and moves one with a position', async () => {
    reply = { ok: true, body: { questionId: ID, version: 1 } };
    const LESSON = '01JTESTCMS1ESS0N000000000A';
    await expect(saveQuestion({}, form({ ...fields, courseId: COURSE, lessonId: LESSON, topicIds: '', position: '2' }))).rejects.toThrow('done=question');
    expect(calls[0]).toEqual({ path: `/cms/courses/${COURSE}/exercises`, init: { method: 'POST', body: { ...written, lessonId: LESSON, position: 2 } }, params: { courseId: COURSE } });
    await expect(saveQuestion({}, form({ ...fields, questionId: ID, lessonId: LESSON, position: '0' }))).rejects.toThrow('done=question');
    expect(calls[1]?.init.body).toEqual({ ...written, lessonId: LESSON, position: 0 });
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

  it('keeps a symbolic key that looks like a number as text', async () => {
    reply = { ok: true, body: { questionId: ID } };
    await expect(saveQuestion({}, form({ ...fields, type: 'symbolic', answerKey: '42', questionId: ID }))).rejects.toThrow('done=question');
    expect((calls[0]?.init.body as { answerKey: unknown }).answerKey).toBe('42');
  });

  it('returns the route error, so the editor keeps the text', async () => {
    reply = { ok: false, status: 400, code: 'VALIDATION_FAILED' };
    await expect(saveQuestion({}, form({ ...fields, questionId: ID }))).resolves.toEqual({ error: 'VALIDATION_FAILED', ref: 'corr-1' });
  });

  it.each([{ questionId: '../x' }, { courseId: 'x' }, { questionId: ID, courseId: COURSE }, { questionId: ID, answerKey: ' ' }, { questionId: ID, rubric: '[' }, { questionId: ID, tolerance: 'abc' }, { questionId: ID, lessonId: 'x' }, { questionId: ID, position: '-1' }, {}])(
    'refuses %o without calling the route',
    async (bad) => {
      await expect(saveQuestion({}, form({ ...fields, ...bad }))).resolves.toEqual({ error: 'VALIDATION_FAILED' });
      expect(calls).toEqual([]);
    },
  );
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
