import { describe, expect, it, vi } from 'vitest';
import { LOCALES } from '../../i18n/config';
import { clearAllLocal, clearLocal, drainSaves, loadLocal, notSavedReason, saveLocal, toAnswer, toDraft } from './answers';
import type { ApiResult } from './api';
import { call, forgetKeyOn, idempotencyKey, rememberNormalDraw } from './api';
import { endsAt, formatClock, POLL_LIMIT_MS, pollDelay, secondsLeft } from './clock';
import { confirmText, examMessages, problemText } from './messages';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    key: (i) => [...map.keys()][i] ?? null,
  };
}

describe('toAnswer', () => {
  it.each([
    ['mc', { text: 'B' }, 'B'],
    ['tf', { text: 'false' }, false],
    ['tf', { text: 'true' }, true],
    ['numeric', { text: '9,81' }, 9.81],
    ['numeric', { text: '9.81', unit: ' m/s^2 ' }, { value: 9.81, unit: 'm/s^2' }],
    ['numeric', { text: '−7' }, -7],
    ['numeric', { text: '-0,5' }, -0.5],
    ['numeric', { text: '1,5e−3' }, 0.0015],
    ['numeric', { text: '7 000' }, 7000],
    ['numeric', { text: '−1\u00a0234\u202f567,5' }, -1234567.5],
    ['symbolic', { text: ' x^2 ' }, ' x^2 '],
    ['symbolic', { text: '2,0*x' }, '2,0*x'],
    ['symbolic', { text: 'sqrt(2,25)+log((2,5))' }, 'sqrt(2,25)+log((2,5))'],
    ['symbolic', { text: 'log(8, 2)' }, 'log(8, 2)'],
    ['symbolic', { text: 'log(1.5,2)+ln(x,2)' }, 'log(1.5,2)+ln(x,2)'],
    ['symbolic', { text: '\\frac{x^{2}}{2}+C' }, 'x^2/2+C'],
    ['symbolic', { text: '√2,5+sin^2(x)+x⁴' }, 'sqrt(2,5)+sin(x)^2+x^4'],
    ['symbolic', { text: '1;2,5|√2;4' }, '1;2,5|sqrt(2);4'],
    ['symbolic', { text: '\\sin^{-1} x' }, '\\sin^{-1} x'],
    ['aiGraded', { text: '\\frac{1}{2} and √2' }, '\\frac{1}{2} and √2'],
    ['aiGraded', { text: 'First, x = 1, 2' }, 'First, x = 1, 2'],
    ['aiGraded', { text: 'Because…' }, 'Because…'],
  ])('encodes a %s draft as the module expects', (type, draft, answer) => {
    expect(toAnswer({ type }, draft)).toEqual(answer);
  });

  it.each([
    ['numeric', { text: 'abc' }],
    ['numeric', { text: '' }],
    ['numeric', { text: '−' }],
    ['numeric', { text: '5−7' }],
    ['numeric', { text: '14/2' }],
    ['numeric', { text: 'sju' }],
    ['numeric', { text: '7 00' }],
    ['numeric', { text: '1 2' }],
    ['numeric', { text: '0 500' }],
    ['numeric', { text: '7000 000' }],
    ['numeric', { text: '1,000,000' }],
    ['numeric', { text: '1.234,5' }],
    ['symbolic', { text: 'log(8,2)' }],
    ['symbolic', { text: 'ln (2,5*x)' }],
    ['symbolic', { text: '1, 2' }],
    ['symbolic', { text: '1,234.5' }],
    ['symbolic', { text: '1,5,2' }],
    ['symbolic', { text: 'sqrt(4, 2)' }],
    ['tf', { text: 'maybe' }],
    ['symbolic', { text: '   ' }],
    ['mc', undefined],
  ])('saves nothing for an unfinished %s draft', (type, draft) => {
    expect(toAnswer({ type }, draft)).toBeUndefined();
  });

  it('round-trips saved answers into drafts', () => {
    expect(toDraft(true)).toEqual({ text: 'true' });
    expect(toDraft(4)).toEqual({ text: '4' });
    expect(toDraft({ value: 2, unit: 'kg' })).toEqual({ text: '2', unit: 'kg' });
    expect(toDraft(['A'])).toEqual({ text: 'A' });
    expect(toDraft(null)).toEqual({ text: '' });
  });
});

describe('notSavedReason', () => {
  it.each([
    ['an unreadable number', 'numeric', { text: '1/3' }, false, false, 'unreadable'],
    ['an unreadable number over a saved one', 'numeric', { text: '1/3' }, true, false, 'unreadable'],
    ['an unreadable edit of a refused answer', 'numeric', { text: '1/3' }, false, true, 'unreadable'],
    ['a unit without a number', 'numeric', { text: '', unit: 'm' }, false, false, 'unreadable'],
    ['a cleared field over a saved answer', 'symbolic', { text: ' ' }, true, false, 'empty'],
    ['a refused answer', 'symbolic', { text: 'x' }, true, true, 'rejected'],
    ['a readable answer', 'numeric', { text: '0,33' }, true, false, undefined],
    ['a refused answer cleared again', 'symbolic', { text: '' }, false, true, undefined],
    ['a decimal comma that waits for its digits', 'symbolic', { text: 'sqrt(2)+2, ' }, false, false, 'halfTyped'],
    ['a second comma in a number', 'symbolic', { text: '1,2,' }, false, false, 'unreadable'],
    ['a comma after no digit', 'symbolic', { text: 'x,' }, false, false, 'unreadable'],
    ['a point that waits for its digits, which the grader reads', 'symbolic', { text: '2.' }, false, false, undefined],
    ['a question never answered', 'numeric', undefined, false, false, undefined],
  ])('judges %s', (_, type, draft, saved, rejected, reason) => {
    expect(notSavedReason({ type }, draft, saved, rejected)).toBe(reason);
  });
});

describe('local drafts', () => {
  it('keeps drafts per attempt, drops malformed entries and clears on submit', () => {
    const storage = memoryStorage();
    saveLocal('A1', { q1: { text: '3' } }, storage);
    expect(loadLocal('A1', storage)).toEqual({ q1: { text: '3' } });
    expect(loadLocal('A2', storage)).toEqual({});
    storage.setItem('qm:exam:A3', '{"q1":{"text":1},"q2":{"text":"ok"}}');
    expect(loadLocal('A3', storage)).toEqual({ q2: { text: 'ok' } });
    storage.setItem('qm:exam:A4', 'not json');
    expect(loadLocal('A4', storage)).toEqual({});
    clearLocal('A1', storage);
    expect(loadLocal('A1', storage)).toEqual({});
  });

  it('never throws when the browser blocks storage', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get: () => { throw new Error('SecurityError'); } });
    try {
      expect(loadLocal('A1')).toEqual({});
      expect(() => (saveLocal('A1', {}), clearLocal('A1'), clearAllLocal())).not.toThrow();
    } finally {
      Reflect.deleteProperty(globalThis, 'localStorage');
    }
  });

  it('never throws when storage refuses a write', () => {
    expect(() => saveLocal('A1', {}, { setItem: () => { throw new Error('quota'); } })).not.toThrow();
  });
});

describe('call', () => {
  const respond = (body: string, status: number) => vi.fn<typeof fetch>(async () => new Response(body, { status }));

  it('returns the body of a success and nothing for 204', async () => {
    expect(await call('/x', {}, respond('{"a":1}', 200))).toEqual({ ok: true, status: 200, body: { a: 1 } });
    expect(await call('/x', {}, vi.fn<typeof fetch>(async () => new Response(null, { status: 204 })))).toEqual({ ok: true, status: 204, body: undefined });
  });

  it('treats an unreadable 2xx other than 204 as a failure with status 0', async () => {
    expect(await call('/x', {}, respond('<html>', 200))).toEqual({ ok: false, problem: { status: 0 } });
    expect(await call('/x', {}, respond('', 200))).toEqual({ ok: false, problem: { status: 0 } });
  });

  it('reads code and bilingual message from problem+json', async () => {
    const problem = '{"status":503,"code":"MAINTENANCE","message":{"en":"Back soon","sv":"Snart tillbaka"}}';
    expect(await call('/x', {}, respond(problem, 503))).toEqual({ ok: false, problem: { status: 503, code: 'MAINTENANCE', message: { en: 'Back soon', sv: 'Snart tillbaka' } } });
  });

  it('turns network failures and non-JSON errors into a problem instead of throwing', async () => {
    expect(await call('/x', {}, vi.fn<typeof fetch>(async () => { throw new TypeError('offline'); }))).toEqual({ ok: false, problem: { status: 0 } });
    expect(await call('/x', {}, respond('<html>', 502))).toEqual({ ok: false, problem: { status: 502 } });
  });

  it('sends same-origin requests under /api/exams/v1 with a JSON content type only when there is a body', async () => {
    const fetchImpl = respond('{}', 200);
    await call('/exams/A/answers/Q', { method: 'PUT', body: '{"answer":1}' }, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0] ?? [];
    expect(url).toBe('/api/exams/v1/exams/A/answers/Q');
    expect(init).toMatchObject({ credentials: 'same-origin', headers: { 'content-type': 'application/json' } });
  });
});

describe('idempotencyKey', () => {
  it('reuses the key for the same scope so a retry replays, and differs per scope', () => {
    const storage = memoryStorage();
    const first = idempotencyKey('submit:A', storage);
    expect(first).toMatch(/^[0-9a-f-]{36}$/);
    expect(idempotencyKey('submit:A', storage)).toBe(first);
    expect(idempotencyKey('submit:B', storage)).not.toBe(first);
  });

  it('forgets the key after a refusal but keeps it for a retry after a network or server failure', () => {
    const storage = memoryStorage();
    const first = idempotencyKey('start:T', storage);
    forgetKeyOn('start:T', { status: 503 }, storage);
    forgetKeyOn('start:T', { status: 0 }, storage);
    expect(idempotencyKey('start:T', storage)).toBe(first);
    forgetKeyOn('start:T', { status: 403, code: 'TIER_REQUIRED' }, storage);
    const blocked = { setItem: () => { throw new Error('blocked'); } };
    expect(() => rememberNormalDraw('A', blocked)).not.toThrow();
    expect(idempotencyKey('start:T', storage)).not.toBe(first);
  });
});

describe('clock', () => {
  it('counts down from the server remainingSec, not the device clock', () => {
    const end = endsAt(90, 1_000);
    expect(secondsLeft(end, 1_000)).toBe(90);
    expect(secondsLeft(end, 31_500)).toBe(60);
    expect(secondsLeft(end, 500_000)).toBe(0);
    expect(endsAt(-5, 0)).toBe(0);
  });

  it('formats minutes and hours', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(605)).toBe('10:05');
    expect(formatClock(3_725)).toBe('1:02:05');
  });

  it('backs off 2, 4, 8, 16 s then polls every 30 s (api.md §2.8)', () => {
    expect([0, 1, 2, 3, 4, 9].map(pollDelay)).toEqual([2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    expect(POLL_LIMIT_MS).toBe(300_000);
  });
});

describe('exam messages', () => {
  it('has every string and item status in both locales', () => {
    const [en, sv] = LOCALES.map(examMessages);
    expect(Object.keys(sv ?? {})).toEqual(Object.keys(en ?? {}));
    expect(Object.keys(sv?.status ?? {})).toEqual(['GRADED', 'PENDING_SYMBOLIC', 'GRADING_AI', 'PENDING_AI', 'NOT_GRADED', 'UNDETERMINED']);
  });

  it.each([
    ['en', '', '1 question is unanswered. ', '2 questions are unanswered. '],
    ['sv', '', '1 fråga är obesvarad. ', '2 frågor är obesvarade. '],
  ] as const)('puts the unanswered questions before each submit question in %s', (locale, ...leads) => {
    const m = examMessages(locale);
    for (const [n, lead] of leads.entries()) {
      expect(confirmText(m, 'submit', n)).toBe(lead + m.confirmSubmit);
      expect(confirmText(m, 'notSaved', n)).toBe(lead + m.confirmNotSaved);
      expect(confirmText(m, 'saveFailed', n)).toBe(lead + m.confirmSaveFailed);
    }
  });

  it('says the time left, the count and the state of a question in both languages, also for one', () => {
    const [en, sv] = [examMessages('en'), examMessages('sv')];
    expect([5, 1].map(en.lessThan)).toEqual(['Less than 5 minutes left', 'Less than 1 minute left']);
    expect([5, 1].map(sv.lessThan)).toEqual(['Mindre än 5 minuter kvar', 'Mindre än 1 minut kvar']);
    expect([en.answered(3, 10), sv.answered(3, 10), sv.answered(1, 1)]).toEqual(['3 of 10 answered', '3 av 10 besvarade', '1 av 1 besvarad']);
    expect([1, 2].map(en.timeUpUnconfirmed)).toEqual(['Time is up. We could not confirm that 1 answer was saved.', 'Time is up. We could not confirm that 2 answers were saved.']);
    expect([1, 2].map(sv.timeUpUnconfirmed)).toEqual(['Tiden är slut. Vi kunde inte bekräfta att 1 svar sparades.', 'Tiden är slut. Vi kunde inte bekräfta att 2 svar sparades.']);
    expect([en.jumpTo(3, en.answerState.notSaved), sv.jumpTo(3, sv.answerState.notSaved)]).toEqual(['Question 3, answer not saved', 'Fråga 3, svaret är inte sparat']);
  });

  it('writes points with a decimal comma in Swedish and a point in English', () => {
    const [en, sv] = [examMessages('en'), examMessages('sv')];
    expect([en.total(16.5, 19), en.total(1.25, 2.5), en.points(0.5, 1), en.points(3, 4)]).toEqual(['Score: 16.5 of 19', 'Score: 1.25 of 2.5', '0.5 / 1 points', '3 / 4 points']);
    expect([sv.total(16.5, 19), sv.total(1.25, 2.5), sv.points(0.5, 1), sv.points(3, 4)]).toEqual(['Poäng: 16,5 av 19', 'Poäng: 1,25 av 2,5', '0,5 / 1 poäng', '3 / 4 poäng']);
  });

  it('prefers the server bilingual maintenance message', () => {
    const m = examMessages('sv');
    expect(problemText(m, 'sv', { status: 503, code: 'MAINTENANCE', message: { en: 'x', sv: 'Tillbaka 10:00' } })).toBe('Tillbaka 10:00');
    expect(problemText(m, 'sv', { status: 503, code: 'MAINTENANCE' })).toBe(m.maintenance);
    expect(problemText(m, 'sv', { status: 403, code: 'TIER_REQUIRED' })).toBe(m.premiumRequired);
    expect(problemText(m, 'sv', { status: 401, code: 'UNAUTHENTICATED' })).toBe(m.signedOut);
    expect(problemText(m, 'sv', { status: 0 })).toBe(m.loadFailed);
  });
});

describe('drainSaves', () => {
  const ok: ApiResult<undefined> = { ok: true, status: 204, body: undefined };
  const fail = (status: number, code?: string): ApiResult<undefined> => ({ ok: false, problem: { status, ...(code ? { code } : {}) } });

  it('clears saved and refused answers, keeps failed ones for a retry', async () => {
    const pending = new Map<string, unknown>([['a', 1], ['b', 'x'.repeat(9000)], ['c', 3], ['d', 4]]);
    const replies: Record<string, ApiResult<undefined>> = { a: ok, b: fail(400, 'VALIDATION_FAILED'), c: fail(0), d: fail(401, 'UNAUTHENTICATED') };
    const outcomes = await drainSaves(pending, async (q) => replies[q] ?? ok);
    expect(Object.fromEntries(outcomes)).toEqual({ a: 'saved', b: 'refused', c: 'failed', d: 'signedOut' });
    expect([...pending.keys()]).toEqual(['c', 'd']);
  });

  it('drops an answer the server holds a newer one for, and retries a conflict that does not carry it', async () => {
    const stale: ApiResult<undefined> = { ok: false, problem: { status: 409, code: 'CONFLICT', extra: { answer: false } } };
    const pending = new Map([['a', 1], ['b', 2]]);
    const outcomes = await drainSaves(pending, async (q) => (q === 'a' ? stale : fail(409, 'CONFLICT')));
    expect(Object.fromEntries(outcomes)).toEqual({ a: 'stale', b: 'failed' });
    expect([...pending.keys()]).toEqual(['b']);
  });

  it('keeps an answer edited while its older value was being saved', async () => {
    const pending = new Map<string, unknown>([['a', 1]]);
    await drainSaves(pending, async () => {
      pending.set('a', 2);
      return ok;
    });
    expect(pending.get('a')).toBe(2);
  });

  it('does not send an answer withdrawn while an earlier one was being saved', async () => {
    const pending = new Map<string, unknown>([['a', 1], ['b', 2]]);
    const save = vi.fn(async () => (pending.delete('b'), ok));
    expect(Object.fromEntries(await drainSaves(pending, save))).toEqual({ a: 'saved' });
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('stops at EXAM_CLOSED without sending the rest', async () => {
    const save = vi.fn(async () => fail(409, 'EXAM_CLOSED'));
    const outcomes = await drainSaves(new Map([['a', 1], ['b', 2]]), save);
    expect(Object.fromEntries(outcomes)).toEqual({ a: 'closed' });
    expect(save).toHaveBeenCalledTimes(1);
  });
});
