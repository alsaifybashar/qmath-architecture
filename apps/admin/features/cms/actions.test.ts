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

const { cmsAction, requestUpload, saveDraft, saveSolution } = await import('./actions');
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

describe('saveSolution', () => {
  const question = { type: 'numeric', stem: { en: '2+2?', sv: '2+2?' }, answerKey: 4 };
  const fields = { questionId: ID, question: JSON.stringify(question), solutionEn: 'Add: $2+2=4$', solutionSv: 'Addera: $2+2=4$' };

  it('saves the next question version with both solutions and goes back to the bank', async () => {
    reply = { ok: true, body: { version: 2 } };
    await expect(saveSolution({}, form(fields))).rejects.toThrow('redirect:/content/questions?done=solution&ref=corr-1');
    expect(calls[0]).toEqual({
      path: `/cms/question-bank/${ID}`,
      init: { method: 'PUT', body: { ...question, solution: { en: 'Add: $2+2=4$', sv: 'Addera: $2+2=4$' } } },
      params: { questionId: ID },
    });
  });

  it('returns the route error, so the editor keeps the text', async () => {
    reply = { ok: false, status: 400, code: 'VALIDATION_FAILED' };
    await expect(saveSolution({}, form(fields))).resolves.toEqual({ error: 'VALIDATION_FAILED', ref: 'corr-1' });
  });

  it.each([{ questionId: '../x' }, { question: '{' }, { question: '[1]' }, { question: 'null' }])('refuses %o without calling the route', async (bad) => {
    await expect(saveSolution({}, form({ ...fields, ...bad }))).resolves.toEqual({ error: 'VALIDATION_FAILED' });
    expect(calls).toEqual([]);
  });
});
