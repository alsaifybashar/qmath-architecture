import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadLocal, saveLocal, unsentScope, type Draft } from './answers';
import type { ApiResult, ExamQuestion, ExamState } from './api';
import { createAttemptSession, type Question } from './attempt-session';

const q = (questionId: string, type: ExamQuestion['type'] = 'numeric'): ExamQuestion => ({ questionId, type, stem: '', maxScore: 1 });
const [Q1, Q2] = [q('Q1'), q('Q2', 'symbolic')];
const saved: ApiResult<undefined> = { ok: true, status: 204, body: undefined };
const fail = (status: number, code?: string): ApiResult<undefined> => ({ ok: false, problem: { status, ...(code ? { code } : {}) } });

function memoryStorage() {
  const map = new Map<string, string>();
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), removeItem: (k: string) => void map.delete(k) };
}

let storage: ReturnType<typeof memoryStorage>;
let answers: Record<string, unknown>;
let status: ExamState['status'];
let remainingSec: number;
const save = vi.fn<(attemptId: string, questionId: string, answer: unknown, typedAgoMs: number) => Promise<ApiResult<undefined>>>();
const submit = vi.fn(async () => ({ ok: true as const, status: 200, body: { attemptId: 'A', gradingStatus: 'COMPLETE' as const, items: [] } }));
const stored = () => loadLocal(unsentScope('A'), storage);
/** The stored drafts without their times. */
const unsent = () => Object.fromEntries(Object.entries(stored()).map(([id, { typedAt: _, ...draft }]) => [id, draft]));
const newer = (answer: unknown): ApiResult<undefined> => ({ ok: false, problem: { status: 409, code: 'CONFLICT', extra: { answer } } });
const yes = () => vi.fn<(question: Question) => boolean>(() => true);

async function open() {
  const onClosed = vi.fn();
  const state = async (): Promise<ApiResult<ExamState>> => ({
    ok: true,
    status: 200,
    body: { attemptId: 'A', status, deadline: '2026-12-25T12:00:00Z', remainingSec, questions: [Q1, Q2], answers: { ...answers } as ExamState['answers'] },
  });
  const session = createAttemptSession('A', onClosed, { api: { state, save, submit }, storage });
  await session.load();
  return { session, onClosed, type: (question: ExamQuestion, text: string) => session.change(question, { text } as Draft) };
}

beforeEach(() => {
  vi.useFakeTimers();
  storage = memoryStorage();
  answers = {};
  status = 'ACTIVE';
  remainingSec = 600;
  submit.mockClear();
  save.mockReset().mockImplementation(async (_, questionId, answer) => ((answers[questionId] = answer), saved));
});
afterEach(() => vi.useRealTimers());

describe('an answer in LaTeX', () => {
  it('is sent as the grader reads it, keeps the text of the student, and counts as saved', async () => {
    const { session, type } = await open();
    type(Q2, '\\frac{x^{2}}{2}+C');
    await vi.advanceTimersByTimeAsync(2_000);
    expect(answers).toEqual({ Q2: 'x^2/2+C' });
    expect(session.view().drafts['Q2']?.text).toBe('\\frac{x^{2}}{2}+C');
    expect(unsent()).toEqual({});
    save.mockClear();
    const again = await open();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(again.session.view().drafts['Q2']?.text).toBe('x^2/2+C');
    expect(save).not.toHaveBeenCalled();
  });

  it('is sent again when the server holds it as typed, from before formulas were converted', async () => {
    answers = { Q1: 5, Q2: '√2' };
    const { session } = await open();
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls).toEqual([['A', 'Q2', 'sqrt(2)', 0]]);
    expect(session.view().drafts['Q2']?.text).toBe('√2');
    expect(session.stateOf('Q2')).toBe('answered');
  });

  it.each([['ACTIVE', 'x²+1'], ['ACTIVE', '√2x'], ['SUBMITTED', '√2']] as const)('is not sent again in an exam that is %s and holds %s', async (now, held) => {
    status = now;
    answers = { Q2: held };
    await open();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(save).not.toHaveBeenCalled();
  });

  it('gives way to a draft that is still on the device', async () => {
    answers = { Q2: '√2' };
    saveLocal(unsentScope('A'), { Q2: { text: '√3', typedAt: Date.now() } }, storage);
    await open();
    await vi.advanceTimersByTimeAsync(0);
    expect(save.mock.calls.map(([, , answer]) => answer)).toEqual(['sqrt(3)']);
  });

  it('above 2 KB is refused by the server, and the student is told', async () => {
    const { session, type } = await open();
    save.mockResolvedValue(fail(400));
    type(Q2, `${'√2+'.repeat(300)}1`);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(String(save.mock.calls[0]?.[2]).length).toBeGreaterThan(2048);
    expect(session.reasonFor('Q2')).toBe('rejected');
    expect(session.stateOf('Q2')).toBe('notSaved');
  });
});

describe('time-up', () => {
  it('retries a failed save within the grace period, then submits', async () => {
    const { session, onClosed, type } = await open();
    save.mockResolvedValue(fail(0));
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    remainingSec = 0;
    await session.resync();
    const submitted = session.timeUp();
    await vi.advanceTimersByTimeAsync(3_000);
    expect(submit).not.toHaveBeenCalled();
    save.mockImplementation(async (_, questionId, answer) => ((answers[questionId] = answer), saved));
    await vi.advanceTimersByTimeAsync(1_000);
    await submitted;
    expect(answers).toEqual({ Q1: 5 });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(unsent()).toEqual({});
  });

  it.each([
    ['fails', async () => fail(0)],
    ['hangs', () => new Promise<never>(() => undefined)],
  ])('submits after 10 s when the save %s, and leaves the answer for the result page', async (_, answer) => {
    remainingSec = 0;
    save.mockImplementation(answer);
    const { session, onClosed, type } = await open();
    type(Q1, '5');
    const submitted = session.timeUp();
    await vi.advanceTimersByTimeAsync(9_000);
    expect(submit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1_500);
    await submitted;
    expect(submit).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(unsent()).toEqual({ Q1: { text: '5' } });
  });

  it('keeps an unsent answer when the save finds the exam closed', async () => {
    save.mockResolvedValue(fail(409, 'EXAM_CLOSED'));
    const { onClosed, type } = await open();
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(unsent()).toEqual({ Q1: { text: '5' } });
  });

  it('keeps only what the server does not hold when the attempt is already submitted on load', async () => {
    saveLocal(unsentScope('A'), { Q1: { text: '5', unit: 'm' }, Q2: { text: 'x' } }, storage);
    // Postgres returns the keys in its own order.
    answers = { Q1: { unit: 'm', value: 5 } };
    status = 'SUBMITTED';
    const { onClosed } = await open();
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(save).not.toHaveBeenCalled();
    expect(unsent()).toEqual({ Q2: { text: 'x' } });
  });
});

describe('drafts on this device', () => {
  it('drops a draft once confirmed, so a later answer from another device stays', async () => {
    const { type } = await open();
    type(Q1, '5');
    expect(unsent()).toEqual({ Q1: { text: '5' } });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(unsent()).toEqual({});
    answers['Q1'] = 7;
    save.mockClear();
    const again = await open();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(save).not.toHaveBeenCalled();
    expect(again.session.view().drafts).toEqual({ Q1: { text: '7' } });
  });

  it('does not write one tab over the other', async () => {
    save.mockResolvedValue(fail(0));
    const [one, two] = [await open(), await open()];
    one.type(Q1, '5');
    two.type(Q2, 'x');
    expect(unsent()).toEqual({ Q1: { text: '5' }, Q2: { text: 'x' } });
  });

  it('keeps a newer draft when an older one is confirmed, and sends it on load', async () => {
    let answerFirst: (r: ApiResult<undefined>) => void = () => undefined;
    save.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    const { type } = await open();
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    type(Q1, '6');
    save.mockResolvedValue(fail(0));
    answerFirst(saved);
    await vi.advanceTimersByTimeAsync(100);
    expect(unsent()).toEqual({ Q1: { text: '6' } });
    save.mockClear();
    await open();
    expect(save).toHaveBeenCalledWith('A', 'Q1', 6, expect.any(Number));
  });

  it('takes a draft of the previous version only where the server has no answer', async () => {
    saveLocal('A', { Q1: { text: '5' }, Q2: { text: 'x' } }, storage);
    answers = { Q1: 7 };
    const { session } = await open();
    await vi.advanceTimersByTimeAsync(100);
    expect(session.view().drafts).toEqual({ Q1: { text: '7' }, Q2: { text: 'x' } });
    expect(answers).toEqual({ Q1: 7, Q2: 'x' });
    expect(loadLocal('A', storage)).toEqual({});
  });
});

describe('a newer answer from another device or tab', () => {
  /** The server's rule (exams-repo.ts, saveAnswer), with `latency` ms to the server and nothing back while `lost`. */
  function server() {
    const net = { latency: 0, lost: false };
    const answeredAt: Record<string, number> = {};
    const put = (questionId: string, answer: unknown, typedAt: number) => {
      if (answeredAt[questionId] !== undefined && answeredAt[questionId] > typedAt && answers[questionId] !== answer) return newer(answers[questionId]);
      answers[questionId] = answer;
      answeredAt[questionId] = Math.max(typedAt, answeredAt[questionId] ?? 0);
      return saved;
    };
    save.mockImplementation(async (_, questionId, answer, typedAgoMs) => {
      const { latency, lost } = net;
      await new Promise((done) => setTimeout(done, latency));
      const result = put(questionId, answer, Date.now() - typedAgoMs);
      return lost ? fail(0) : result;
    });
    return { net, put };
  }

  it('sends how long ago the answer was typed, also after a reload', async () => {
    save.mockResolvedValue(fail(0));
    const { type } = await open();
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(800);
    expect(save).toHaveBeenLastCalledWith('A', 'Q1', 5, 800);
    await vi.advanceTimersByTimeAsync(59_200);
    save.mockClear();
    await open();
    expect(save).toHaveBeenCalledWith('A', 'Q1', 5, 60_000);
  });

  it.each(['reconnects', 'reloads'])('wins over an unsent older one when this device %s: shown, said once, not sent again', async (how) => {
    save.mockResolvedValue(fail(0));
    const first = await open();
    first.type(Q1, '5');
    await vi.advanceTimersByTimeAsync(2_000);
    server().put('Q1', 7, Date.now());
    const { session, onClosed } = how === 'reloads' ? await open() : first;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(session.view()).toMatchObject({ drafts: { Q1: { text: '7' } }, sync: 'saved', locked: false });
    expect([...session.view().replaced]).toEqual(['Q1']);
    expect(session.notSaved()).toEqual([]);
    expect(answers).toEqual({ Q1: 7 });
    expect(unsent()).toEqual({});
    expect(onClosed).not.toHaveBeenCalled();
    save.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(save).not.toHaveBeenCalled();
    session.change(Q1, { text: '8' });
    expect(session.view().replaced.size).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(answers).toEqual({ Q1: 8 });
  });

  it('also wins over a draft stored without its time, which still fills an empty answer', async () => {
    const { put } = server();
    put('Q1', 7, Date.now());
    saveLocal(unsentScope('A'), { Q1: { text: '5' }, Q2: { text: 'x' } }, storage);
    const { session } = await open();
    await vi.advanceTimersByTimeAsync(100);
    expect(answers).toEqual({ Q1: 7, Q2: 'x' });
    expect(session.view().drafts).toMatchObject({ Q1: { text: '7' }, Q2: { text: 'x' } });
    expect([...session.view().replaced]).toEqual(['Q1']);
    expect(unsent()).toEqual({});
  });

  it.each([
    ['is slow', false],
    ['loses its response', true],
  ])('does not mistake an edit typed during a save that %s for an old one', async (_, lost) => {
    const { net } = server();
    Object.assign(net, { latency: 5_000, lost });
    const { session, type } = await open();
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    type(Q1, '6');
    Object.assign(net, { latency: 0, lost: false });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(answers).toEqual({ Q1: 6 });
    expect(session.view()).toMatchObject({ drafts: { Q1: { text: '6' } }, sync: 'saved' });
    expect(session.view().replaced.size).toBe(0);
    expect(unsent()).toEqual({});
  });

  it('dates an edit no later than the save timeout when the device sleeps during a save', async () => {
    let wake: (r: ApiResult<undefined>) => void = () => undefined;
    save.mockImplementationOnce(() => new Promise((resolve) => (wake = resolve)));
    const { type } = await open();
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(800);
    type(Q1, '6');
    const sentAt = Date.now();
    vi.setSystemTime(sentAt + 3_600_000);
    save.mockResolvedValue(fail(0));
    wake(fail(0));
    await vi.advanceTimersByTimeAsync(0);
    expect(stored()['Q1']).toEqual({ text: '6', typedAt: sentAt + 10_000 });
  });

  it('says nothing when a lost save is sent again', async () => {
    const { net } = server();
    Object.assign(net, { latency: 5_000, lost: true });
    const { session, type } = await open();
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    Object.assign(net, { latency: 0, lost: false });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(save).toHaveBeenCalledTimes(2);
    expect(session.view()).toMatchObject({ drafts: { Q1: { text: '5' } }, sync: 'saved' });
    expect(session.view().replaced.size).toBe(0);
  });

  it.each([
    ['6', { Q1: 6 }],
    ['', { Q1: 7 }],
  ])('keeps the field as edited (%j) when the older answer is refused meanwhile', async (text, after) => {
    let answerFirst: (r: ApiResult<undefined>) => void = () => undefined;
    save.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    const { session, type } = await open();
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    answers['Q1'] = 7;
    type(Q1, text);
    answerFirst(newer(7));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(session.view().drafts['Q1']).toEqual({ text });
    expect(session.view().replaced.size).toBe(0);
    expect(session.reasonFor('Q1')).toBe(text === '' ? 'empty' : undefined);
    expect(answers).toEqual(after);
  });

  it("leaves another tab's newer draft on the device", async () => {
    save.mockResolvedValue(fail(0));
    const [one, two] = [await open(), await open()];
    one.type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    two.type(Q1, '6');
    save.mockImplementation(async (_, _q, answer) => (answer === 5 ? newer(7) : fail(0)));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(one.session.view().drafts['Q1']).toEqual({ text: '7' });
    expect(unsent()).toEqual({ Q1: { text: '6' } });
  });

  it('stops a submit when it replaces an answer on the page, but not the submit at time-up', async () => {
    save.mockResolvedValue(newer(7));
    const { session, onClosed, type } = await open();
    type(Q1, '5');
    await session.submit(yes());
    expect(session.view()).toMatchObject({ locked: false, drafts: { Q1: { text: '7' } } });
    expect(submit).not.toHaveBeenCalled();
    await session.submit(yes());
    expect(onClosed).toHaveBeenCalledTimes(1);

    const late = await open();
    late.type(Q1, '5');
    await late.session.timeUp();
    expect(late.onClosed).toHaveBeenCalledTimes(1);
  });
});

describe('the state of a question in the list', () => {
  const states = (session: Awaited<ReturnType<typeof open>>['session']) => [session.stateOf('Q1'), session.stateOf('Q2')];

  it('agrees with the counts before submitting while an answer is typed, saved, unreadable and cleared', async () => {
    const { session, type } = await open();
    const seen: string[][] = [];
    const look = () => {
      seen.push(states(session));
      expect(states(session).filter((s) => s === 'unanswered')).toHaveLength(session.unanswered());
      expect(states(session).filter((s) => s === 'notSaved')).toHaveLength(session.notSaved().length);
    };
    look();
    for (const text of ['1', '1/3', '']) {
      type(Q1, text);
      look();
    }
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    look();
    type(Q1, '');
    look();
    expect(seen.map(([first]) => first)).toEqual(['unanswered', 'answered', 'notSaved', 'unanswered', 'answered', 'notSaved']);
    expect(seen.every(([, second]) => second === 'unanswered')).toBe(true);
  });

  it('says that a refused answer is not saved, until it is changed', async () => {
    save.mockResolvedValueOnce(fail(400, 'VALIDATION_FAILED'));
    const { session, type } = await open();
    type(Q2, 'x^');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(states(session)).toEqual(['unanswered', 'notSaved']);
    type(Q2, 'x^2');
    expect(states(session)).toEqual(['unanswered', 'answered']);
  });

  it('counts a newer answer from another device, also over an answer that waits for the connection', async () => {
    save.mockResolvedValueOnce(fail(0)).mockResolvedValue(newer(7));
    const { session, type } = await open();
    type(Q1, '5');
    await vi.advanceTimersByTimeAsync(1_000);
    expect(session.view().sync).toBe('unsaved');
    expect(states(session)).toEqual(['answered', 'unanswered']);
    await vi.advanceTimersByTimeAsync(5_000);
    expect([...session.view().replaced]).toEqual(['Q1']);
    expect(states(session)).toEqual(['answered', 'unanswered']);
  });
});

describe('submit', () => {
  it('counts a question as unanswered only when nothing is typed and nothing is saved', async () => {
    const { session, type } = await open();
    expect(session.unanswered()).toBe(2);
    type(Q1, '1/3');
    expect(session.unanswered()).toBe(1);
    type(Q1, '');
    expect(session.unanswered()).toBe(2);
    type(Q1, '5');
    type(Q2, 'x');
    expect(session.unanswered()).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    type(Q2, '');
    expect(session.unanswered()).toBe(0);
    expect(session.notSaved()).toEqual(['Q2']);
  });

  it('asks again when a save already on its way is refused', async () => {
    let refuse: (r: ApiResult<undefined>) => void = () => undefined;
    save.mockImplementationOnce(() => new Promise((resolve) => (refuse = resolve)));
    const { session, type } = await open();
    type(Q2, 'x^');
    await vi.advanceTimersByTimeAsync(1_000);
    const ask = vi.fn((question: Question) => question === 'submit');
    const submitted = session.submit(ask);
    refuse(fail(400, 'VALIDATION_FAILED'));
    await submitted;
    expect(ask.mock.calls).toEqual([['submit'], ['saveFailed']]);
    expect(submit).not.toHaveBeenCalled();
    expect(session.view().locked).toBe(false);
  });

  it('does not ask about a refusal that a later save has cleared', async () => {
    save.mockResolvedValueOnce(fail(400, 'VALIDATION_FAILED'));
    const { session, onClosed, type } = await open();
    type(Q2, 'x^');
    await vi.advanceTimersByTimeAsync(1_000);
    type(Q2, 'x^2');
    const ask = yes();
    await session.submit(ask);
    expect(ask.mock.calls).toEqual([['submit']]);
    expect(answers).toEqual({ Q2: 'x^2' });
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('asks first about an answer known not to be saved, and only once', async () => {
    const { session, type } = await open();
    type(Q1, '1/3');
    const ask = yes();
    await session.submit(ask);
    expect(ask.mock.calls).toEqual([['notSaved']]);
    expect(unsent()).toEqual({ Q1: { text: '1/3' } });
  });

  it.each([
    ['stays in the exam', false],
    ['submits without it', true],
  ])('asks when the last save fails on the network, and %s on the answer', async (_, goOn) => {
    save.mockResolvedValue(fail(0));
    const { session, onClosed, type } = await open();
    type(Q1, '5');
    const ask = vi.fn((question: Question) => question === 'submit' || goOn);
    await session.submit(ask);
    expect(ask.mock.calls).toEqual([['submit'], ['saveFailed']]);
    expect(submit).toHaveBeenCalledTimes(goOn ? 1 : 0);
    expect(onClosed).toHaveBeenCalledTimes(goOn ? 1 : 0);
    expect(session.view().locked).toBe(goOn);
    expect(unsent()).toEqual({ Q1: { text: '5' } });
  });

  it('hands over to the time-up when the time runs out during a manual submit', async () => {
    let answerFirst: (r: ApiResult<undefined>) => void = () => undefined;
    save.mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)));
    remainingSec = 1;
    const { session, onClosed, type } = await open();
    type(Q1, '5');
    const ask = yes();
    const manual = session.submit(ask);
    await vi.advanceTimersByTimeAsync(1_000);
    const timed = session.timeUp();
    answerFirst(fail(0));
    await vi.advanceTimersByTimeAsync(2_000);
    await Promise.all([manual, timed]);
    expect(ask.mock.calls).toEqual([['submit']]);
    expect(answers).toEqual({ Q1: 5 });
    expect(submit).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledTimes(1);
  });

  it('locks the questions, so an edit during the submit cannot be typed and lost', async () => {
    let finish: (r: ApiResult<undefined>) => void = () => undefined;
    save.mockImplementationOnce((_, questionId, answer) => new Promise((resolve) => (finish = (r) => ((answers[questionId] = answer), resolve(r)))));
    const { session, type } = await open();
    type(Q1, '5');
    const submitted = session.submit(yes());
    await vi.advanceTimersByTimeAsync(0);
    expect(session.view().locked).toBe(true);
    type(Q1, '6');
    expect(session.view().drafts['Q1']).toEqual({ text: '5' });
    finish(saved);
    await submitted;
    expect(answers).toEqual({ Q1: 5 });
  });

  it('unlocks and says so when the submit fails', async () => {
    submit.mockResolvedValueOnce(fail(503) as never);
    const { session, onClosed } = await open();
    await session.submit(yes());
    expect(session.view()).toMatchObject({ locked: false, submitProblem: { status: 503 } });
    expect(onClosed).not.toHaveBeenCalled();
  });
});
