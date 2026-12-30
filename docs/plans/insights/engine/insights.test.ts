// node --test insights.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claims, insights, LIMITS, measure, toRows, wilsonLow, type Answer } from './insights.ts';
import { simulate, type Profile } from './students.ts';

const answer = (i: number, over: Partial<Answer> = {}): Answer => ({
  exerciseId: `e${i}`, topicIds: ['t'], difficulty: 'medium', answeredAt: new Date(Date.UTC(2026, 0, 1 + i, 12)).toISOString(),
  status: 'GRADED', correct: true, durationSec: 60, hintsUsed: 0, ...over,
});
const share = (p: Profile, n: number, code: string) => Array.from({ length: 60 }, (_, s) => claims(measure(simulate(p, n, 5000 + s).answers))).filter((c) => (c as string[]).includes(code)).length / 60;

test('each pattern is found in its student at 1000 answers, and rarely in a steady one', () => {
  for (const [p, code] of [['improving', 'IMPROVING'], ['forgetting', 'FORGETTING'], ['rushing', 'TOO_FAST'], ['hintReliant', 'HINTS']] as const) {
    assert.ok(share(p, 1000, code) >= 0.35, `${code} ${share(p, 1000, code)}`);
    assert.ok(share('steady', 1000, code) <= 0.1, `steady ${code}`);
  }
});

test('a student with few answers gets no claim', () => {
  for (let s = 0; s < 50; s++) assert.deepEqual(claims(measure(simulate('new', 8, s).answers)), []);
  assert.deepEqual(insights([], [], '2026-01-01'), { firstTries: 0, findings: [] });
});

test('harder exercises do not read as getting worse, nor easier ones as getting better', () => {
  const rows = Array.from({ length: 200 }, (_, i) => answer(i, { difficulty: i < 100 ? 'easy' : 'hard', correct: i < 100 ? i % 10 !== 0 : i % 2 === 0 }));
  assert.equal(measure(rows).improving.nowN, 0);
  assert.deepEqual(claims(measure([...rows].reverse().map((r, i) => ({ ...r, answeredAt: answer(i).answeredAt })))), []);
});

test('0 seconds is not fast', () => {
  const rows = Array.from({ length: 100 }, (_, i) => answer(i, i % 2 ? { durationSec: 0, correct: false } : {}));
  assert.equal(measure(rows).tooFast.nowN, 0);
  assert.deepEqual(measure(rows).fastWrong, []);
});

test('an unreadable answer is not wrong, but counts as practice and as the first try', () => {
  const rows = [answer(0, { status: 'UNDETERMINED', correct: false }), answer(20, { exerciseId: 'e0' })];
  assert.deepEqual(measure(rows).mistakes, { wrong: 0, repaired: 0 });
  assert.deepEqual(toRows(rows).map((r) => [r.first, r.daysSince]), [[false, 20]]);
});

test('attemptNo decides the first try when the history is cut', () => {
  assert.equal(measure([answer(0, { attemptNo: 3 }), answer(1, { attemptNo: 1 })]).firstTries, 1);
});

test('the day is the Stockholm date', () => {
  assert.equal(toRows([answer(0, { answeredAt: '2026-01-01T23:30:00Z' })])[0]?.day, '2026-01-02');
});

test('at most three, good news first, facts last', () => {
  for (let s = 0; s < 40; s++) {
    const x = simulate('improving', 1000, s);
    const { findings } = insights(x.answers, x.topics, x.today);
    assert.ok(findings.length <= 3);
    assert.ok(findings.findIndex((y) => y.code === 'IMPROVING') <= 0);
    assert.deepEqual([...findings].sort((a, b) => a.kind.localeCompare(b.kind)).map((y) => y.code), findings.map((y) => y.code));
  }
});

test('Wilson lower bound', () => assert.ok(Math.abs(wilsonLow(8, 10, 1.96) - 0.4902) < 1e-3));

test('1,000 answers take well under a second', () => {
  const x = simulate('steady', 1000, 1);
  const t = performance.now();
  measure(x.answers);
  const ms = performance.now() - t;
  console.log(`measure: ${ms.toFixed(1)} ms; z ${LIMITS.z}`);
  assert.ok(ms < 500);
});
