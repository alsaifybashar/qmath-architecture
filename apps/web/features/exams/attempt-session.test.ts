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
const save = vi.fn<(attemptId: string, questionId: string, answer: unknown) => Promise<ApiResult<undefined>>>();
const submit = vi.fn(async () => ({ ok: true as const, status: 200, body: { attemptId: 'A', gradingStatus: 'COMPLETE' as const, items: [] } }));
const unsent = () => loadLocal(unsentScope('A'), storage);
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
    expect(save).toHaveBeenCalledWith('A', 'Q1', 6);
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

describe('submit', () => {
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
