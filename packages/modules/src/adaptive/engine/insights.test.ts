import type { Difficulty } from '@qmath/contracts/events/difficulty';
import { describe, expect, it } from 'vitest';
import { STRONG, targetLevel, WEAK } from '../domain/level.js';
import { BKT, hintedEvidence, traceMastery } from './bkt.js';
import { claims, insights, measure, toRows, wilsonLow, type Answer } from './insights.js';
import { reviewDate } from './review.js';

const answer = (i: number, over: Partial<Answer> = {}): Answer => ({
  exerciseId: `e${i}`, topicIds: ['t'], difficulty: 'medium', answeredAt: new Date(Date.UTC(2026, 0, 1 + i, 12)).toISOString(),
  status: 'GRADED', correct: true, durationSec: 60, hintsUsed: 0, attemptNo: 1, ...over,
});
const many = (n: number, over: (i: number) => Partial<Answer>) => Array.from({ length: n }, (_, i) => answer(i, over(i)));
const claimsOf = (answers: readonly Answer[]) => claims(measure(toRows(answers)));

const PROFILES = ['steady', 'improving', 'forgetting', 'rushing', 'hintReliant'] as const;
type Profile = (typeof PROFILES)[number];
const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5);
const TOPICS = 40;
const PER_LEVEL = 8;
const LEVELS: readonly Difficulty[] = ['easy', 'medium', 'hard'];

/** Seeded, so a run always sees the same students. */
function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) };
}

/**
 * A synthetic student of docs/plans/insights/engine/students.ts, served by the real mastery, level and review rules. Topic,
 * exercise and day effects make the answers hang together, and later topics are harder.
 */
function simulate(profile: Profile, n: number, seed: number): Answer[] {
  const r = rng(seed * 7919 + PROFILES.indexOf(profile) * 104729 + 13);
  const isoDay = (d: number) => new Date(START + d * DAY).toISOString().slice(0, 10);
  const base = 0.5 + 0.6 * r.n();
  const pace = Math.log(90) + 0.3 * r.n();
  const hintP = profile === 'hintReliant' ? 0.7 : 0.05 + 0.2 * r.u();
  const items = new Map<string, { effect: number; attempts: number }>();
  const topics = Array.from({ length: TOPICS }, (_, i) => ({
    id: `T${String(i).padStart(2, '0')}`, ease: 0.7 * r.n() + 0.4 - (0.8 * i) / TOPICS, mastery: BKT.prior as number, misses: 0, first: 0, reviewOn: '',
    days: new Map<number, boolean>(), quota: r.u() < 0.4 ? 3 + Math.floor(r.u() * 4) : 8 + Math.floor(r.u() * 8),
  }));
  type Topic = (typeof topics)[number];
  const pick = <T>(from: readonly T[]) => from[Math.floor(r.u() * from.length)] as T;
  const answers: Answer[] = [];
  const wrongOpen: { id: string; t: Topic; level: Difficulty }[] = [];
  let day = 0;
  let current = 0;
  while (answers.length < n) {
    const mood = 0.3 * r.n();
    const seenToday = new Map<string, number>();
    let count = 3 + Math.floor(r.u() * 11);
    let clock = START + day * DAY + 15 * 3_600_000;
    let topic: Topic | undefined;
    while (count-- > 0 && answers.length < n) {
      const retry = wrongOpen.length > 0 && r.u() < 0.2 ? wrongOpen.splice(Math.floor(r.u() * wrongOpen.length), 1)[0] : undefined;
      if (!topic || r.u() < 0.2) {
        const met = topics.slice(0, current + 1);
        const due = met.filter((t) => t.mastery >= STRONG && t.reviewOn !== '' && t.reviewOn <= isoDay(day));
        const weak = met.filter((t) => t.mastery < WEAK && t.first > 0).sort((a, b) => a.mastery - b.mastery);
        const x = r.u();
        if (due.length > 0 && x < 0.3) topic = pick(due);
        else if (weak.length > 0 && x < 0.5) topic = weak[0] as Topic;
        else {
          topic = topics[current] as Topic;
          if (topic.first >= topic.quota && current < TOPICS - 1) topic = topics[++current] as Topic;
        }
      }
      const t = retry?.t ?? topic;
      // Lessons and free choice ignore the level that fits.
      const level = retry?.level ?? (r.u() < 0.4 ? pick(LEVELS) : targetLevel(t.mastery, t.misses));
      const all = Array.from({ length: PER_LEVEL }, (_, i) => `${t.id}-${level}-${i}`);
      const fresh = all.filter((x) => !items.has(x));
      const id = retry?.id ?? pick(fresh.length > 0 ? fresh : all);
      const item = items.get(id) ?? { effect: 0.5 * r.n(), attempts: 0 };
      items.set(id, item);
      const isFirst = ++item.attempts === 1;
      const lastDay = Math.max(-1, ...[...t.days.keys()].filter((d) => d < day));
      const warm = seenToday.get(t.id) ?? 0;
      let logit = base + t.ease + mood + item.effect + (level === 'easy' ? 1 : level === 'hard' ? -1 : 0);
      if (!isFirst) logit += 1.2;
      if (profile === 'improving') logit += Math.min(2, 0.15 * t.first) - 0.3 + 0.8 * Math.min(1, answers.length / 300);
      if (profile === 'forgetting' && lastDay >= 0 && day - lastDay >= 14) logit -= 1.8 * 0.7 ** warm;
      const rush = profile === 'rushing' && r.u() < 0.3;
      if (rush) logit -= 1.6;
      const usesHint = r.u() < hintP * (level === 'hard' ? 1.3 : 1);
      if (usesHint) logit += 1;
      const right = r.u() < 0.08 + 0.89 / (1 + Math.exp(-logit));
      const sec = Math.exp(pace + (level === 'hard' ? 0.35 : level === 'easy' ? -0.35 : 0) - 0.25 * item.effect + 0.5 * r.n()) * (rush ? 0.3 : 1) * (usesHint ? 1.2 : 1) * (r.u() < 0.05 ? 5 : 1);
      const status = r.u() < 0.03 ? 'UNDETERMINED' : 'GRADED';
      const correct = status === 'GRADED' && right;
      const hintsUsed = usesHint ? 1 + Math.floor(r.u() * 3) : 0;
      const next = `T${String(Math.min(TOPICS - 1, Number(t.id.slice(1)) + 1)).padStart(2, '0')}`;
      answers.push({
        exerciseId: id, topicIds: id.endsWith('-0') ? [t.id, next] : [t.id], difficulty: id.endsWith('-1') ? null : level, answeredAt: new Date(clock).toISOString(),
        status, correct, durationSec: r.u() < 0.15 ? 0 : Math.min(3600, Math.max(1, Math.round(sec))), hintsUsed, attemptNo: item.attempts,
      });
      clock += sec * 1000 + 20_000;
      seenToday.set(t.id, warm + 1);
      if (!correct) wrongOpen.push({ id, t, level });
      if (isFirst) {
        t.first++;
        t.mastery = traceMastery(t.mastery, hintedEvidence(Number(correct), hintsUsed));
        t.misses = correct ? 0 : t.misses + 1;
      }
      t.days.set(day, (t.days.get(day) ?? false) || !correct);
      t.reviewOn = reviewDate([...t.days].map(([d, failed]) => ({ day: isoDay(d), failed })), t.mastery);
    }
    day += 1 + Math.floor(-Math.log(1 - r.u()) * 1.2) + (r.u() < 0.03 ? 14 + Math.floor(r.u() * 21) : 0);
  }
  return answers;
}

describe('patterns', () => {
  const STUDENTS = 40;
  const found = (p: Profile) => Array.from({ length: STUDENTS }, (_, s) => claimsOf(simulate(p, 1000, 5000 + s)));

  it('finds each pattern in its student at 1,000 answers, and rarely in a steady one', { timeout: 120_000 }, () => {
    const steady = found('steady');
    for (const [p, code] of [['improving', 'IMPROVING'], ['forgetting', 'FORGETTING'], ['rushing', 'TOO_FAST'], ['hintReliant', 'HINTS']] as const) {
      const share = (all: string[][]) => all.filter((c) => c.includes(code)).length / STUDENTS;
      expect(share(found(p)), code).toBeGreaterThanOrEqual(0.35);
      expect(share(steady), `steady ${code}`).toBeLessThanOrEqual(0.1);
    }
    expect(steady.filter((c) => c.length === 0).length / STUDENTS).toBeGreaterThanOrEqual(0.9);
  });

  it('claims nothing below 10 answers on a side, however clear the difference', () => {
    // Quick answers are all wrong, the others all right.
    const quick = (n: number) => many(60, (i) => (i % 6 === 1 && i < 6 * n ? { durationSec: 5, correct: false } : {}));
    expect(claimsOf(quick(9))).toEqual([]);
    expect(claimsOf(quick(10))).toEqual(['TOO_FAST']);
    const later = (n: number) => many(2 * n, (i) => ({ correct: i >= n }));
    expect(claimsOf(later(9))).toEqual([]);
    expect(claimsOf(later(10))).toEqual(['IMPROVING']);
    const hints = (n: number) => many(n, () => ({ hintsUsed: 1 }));
    expect(claimsOf(hints(9))).toEqual([]);
    expect(claimsOf(hints(10))).toEqual(['HINTS']);
  });

  it('does not read harder exercises as getting worse, nor easier ones as getting better', () => {
    const rows = many(200, (i) => ({ difficulty: i < 100 ? 'easy' : 'hard', correct: i < 100 ? i % 10 !== 0 : i % 2 === 0 }));
    expect(measure(toRows(rows)).improving.nowN).toBe(0);
    expect(claimsOf([...rows].reverse().map((a, i) => ({ ...a, answeredAt: answer(i).answeredAt })))).toEqual([]);
  });

  it('does not take exercises without a topic for one topic', () => {
    expect(claimsOf(many(40, (i) => ({ topicIds: [], correct: i >= 20 })))).toEqual([]);
  });

  it('does not take 0 seconds for fast', () => {
    const m = measure(toRows(many(100, (i) => (i % 2 ? { durationSec: 0, correct: false } : {}))));
    expect(m.tooFast.nowN).toBe(0);
    expect(m.fastWrong).toEqual([]);
  });

  it('calculates the Wilson lower bound', () => expect(wilsonLow(8, 10, 1.96)).toBeCloseTo(0.4902, 3));
});

describe('insights', () => {
  it('has nothing to say to a student without answers', () => {
    const none = { firstTries: 0, right: 0, groups: [] };
    expect(insights([], [])).toEqual({
      firstTries: 0, findings: [], mistakes: { open: 0, repaired: 0 }, topics: new Map(),
      levels: [{ difficulty: 'easy', ...none }, { difficulty: 'medium', ...none }, { difficulty: 'hard', ...none }],
    });
  });

  it('gives at most three findings, the good news first and facts last', () => {
    for (let s = 0; s < 40; s++) {
      const { findings } = insights(simulate('improving', 300, s), ['T00', 'T01']);
      expect(findings.length).toBeLessThanOrEqual(3);
      expect(findings.findIndex((f) => f.code === 'IMPROVING')).toBeLessThanOrEqual(0);
      expect(findings.map((f) => f.kind)).toEqual(findings.map((f) => f.kind).sort());
    }
    // Three patterns hold here, so the topic to review and the open mistakes give way.
    const all = many(80, (i) => ({ hintsUsed: 1, ...(i < 40 && i % 4 !== 0 ? { correct: false, durationSec: 5 } : {}) }));
    expect(insights(all, ['t']).findings).toMatchObject([
      { code: 'IMPROVING', kind: 'claim', now: 1, other: 0.25, answers: 80 },
      { code: 'TOO_FAST', kind: 'claim', now: 0, other: 1, answers: 80, exerciseIds: expect.arrayContaining(['e1', 'e39']) },
      { code: 'HINTS', kind: 'claim', withHint: 50, right: 50, topicId: 't' },
    ]);
  });

  it('gives the facts from 10 first tries on', () => {
    const wrongOnce = (n: number) => insights(many(n, (i) => ({ correct: i > 0 })), ['t', 'u']);
    expect(wrongOnce(9)).toMatchObject({ firstTries: 9, findings: [], mistakes: { open: 1, repaired: 0 } });
    expect(wrongOnce(10).findings).toEqual([
      { code: 'REVIEW_DUE', kind: 'fact', topicId: 't', count: 2 },
      { code: 'OPEN_MISTAKES', kind: 'fact', open: 1, wrong: 1 },
    ]);
  });

  it('leaves out an unreadable answer, which is not wrong, but counts it as practice and as the first try', () => {
    const answers = [answer(0, { status: 'UNDETERMINED', correct: false }), answer(20, { exerciseId: 'e0', attemptNo: 2 })];
    expect(toRows(answers).map((r) => [r.first, r.daysSince])).toEqual([[false, 20]]);
    const { firstTries, mistakes, topics } = insights(answers, []);
    expect({ firstTries, mistakes }).toEqual({ firstTries: 0, mistakes: { open: 0, repaired: 0 } });
    expect(topics.get('t')).toEqual({ answers: 1, firstTries: 0, right: 0, rightWithHint: 0, mistakes: { open: 0, repaired: 0 }, lastFive: [true] });
  });

  it('counts a repeat as no first try when the history is cut before the first one', () => {
    expect(insights([answer(0, { attemptNo: 3 }), answer(1)], []).firstTries).toBe(1);
  });

  it('counts per topic, whatever the order of the answers: a repeat repairs a mistake and is among the last five', () => {
    const answers = [
      answer(0, { correct: false }),
      answer(1, { topicIds: ['t', 'u'], hintsUsed: 2 }),
      answer(2),
      answer(3, { correct: false, hintsUsed: 1 }),
      answer(4),
      answer(5, { exerciseId: 'e0', attemptNo: 2, hintsUsed: 3 }),
    ];
    const { topics, mistakes } = insights(answers.toReversed(), []);
    expect(topics).toEqual(new Map([
      ['t', { answers: 6, firstTries: 5, right: 3, rightWithHint: 1, mistakes: { open: 1, repaired: 1 }, lastFive: [true, true, false, true, true] }],
      ['u', { answers: 1, firstTries: 1, right: 1, rightWithHint: 1, mistakes: { open: 0, repaired: 0 }, lastFive: [true] }],
    ]));
    expect(mistakes).toEqual({ open: 1, repaired: 1 });
  });

  it('gives the right first tries of each level in groups of 20 up to the newest, by Stockholm date; no level is medium', () => {
    const answers = many(45, (i) => ({ difficulty: i % 2 ? null : 'medium', correct: i >= 25, answeredAt: new Date(Date.UTC(2026, 0, 1 + i, 23, 30)).toISOString() }));
    expect(insights([...answers, answer(50, { difficulty: 'hard' })], []).levels).toEqual([
      { difficulty: 'easy', firstTries: 0, right: 0, groups: [] },
      // The 5 oldest fill no group. 23:30 in UTC is the next day in Stockholm.
      { difficulty: 'medium', firstTries: 45, right: 20, groups: [{ until: '2026-01-26', right: 0 }, { until: '2026-02-15', right: 20 }] },
      { difficulty: 'hard', firstTries: 1, right: 1, groups: [] },
    ]);
  });

  it('takes well under a second for 1,000 answers', () => {
    const answers = simulate('steady', 1000, 1);
    const start = performance.now();
    insights(answers, []);
    expect(performance.now() - start).toBeLessThan(500);
  });
});
