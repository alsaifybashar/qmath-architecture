import { DIFFICULTY_LEVELS, type Difficulty } from '@qmath/contracts/events/difficulty';
import type { AnswerRecord } from '../../exams/answer-history/index.js';

/**
 * A student's answers in, findings and counts out (ADR-0063). Pure. The limits come from a simulation of students
 * (docs/plans/insights/report.md); change them only together with a new run.
 */

// `stockholmDate` (review.ts) with one formatter: that function builds a new one per call, about 1 s for 1,000 answers.
const DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' });

export interface Answer extends AnswerRecord {
  /** null counts as medium, as in domain/level.ts. */
  difficulty: Difficulty | null;
  /** False once the exercise is unpublished: its answers still count, but the student can no longer repair a mistake in it. */
  published: boolean;
}

const LIMITS = {
  /** One-sided, per claim. */
  z: 2.33,
  /** Answers on each side, counting only strata that hold both sides. */
  minSide: 10,
  /** A smaller difference is not worth a student's time, however certain. */
  minGap: 0.1,
  /** Forgetting must also point the same way without the topic strata; see `measure`. */
  zForgettingByLevel: 1,
  breakDays: 14,
  recentDays: 7,
  fastShare: 0.5,
  /** Hints: more than a third of the last right first tries needed one. */
  hintWindow: 50,
  hintShare: 1 / 3,
  /** Facts without a claim. */
  minFacts: 10,
} as const;

/** Right first tries over time come in groups of this many answers. */
const GROUP = 20;
/** The newest quick wrong answers that a finding names: content takes at most 50 IDs at a time. */
const FAST_WRONG = 50;

/** One answer in a comparison. `now` is the situation the claim is about. */
interface Observation { now: boolean; right: boolean; stratum: string; day: string }
interface Gap { nowN: number; otherN: number; nowShare: number; otherShare: number; gap: number; z: number }

/**
 * Compares the share of right answers in two situations, only inside a stratum: a stratum seen in one situation says nothing
 * and is left out. `gap` is the Mantel-Haenszel risk difference. `z` divides by the larger of the Cochran-Mantel-Haenszel
 * error and an error clustered by study day, as the answers of one day rise and fall together.
 */
function compare(rows: readonly Observation[]): Gap {
  let nowN = 0, otherN = 0, weight = 0, nowSum = 0, otherSum = 0, score = 0, variance = 0;
  const perDay = new Map<string, number>();
  for (const s of groupBy(rows, (r) => r.stratum).values()) {
    const n = s.length;
    const n1 = s.filter((r) => r.now).length;
    const n0 = n - n1;
    if (n1 === 0 || n0 === 0) continue;
    const right = s.filter((r) => r.right).length;
    const right1 = s.filter((r) => r.now && r.right).length;
    const w = (n1 * n0) / n;
    nowN += n1;
    otherN += n0;
    weight += w;
    nowSum += (w * right1) / n1;
    otherSum += (w * (right - right1)) / n0;
    score += right1 - (n1 * right) / n;
    variance += (n1 * n0 * right * (n - right)) / (n * n * (n - 1));
    for (const r of s) perDay.set(r.day, (perDay.get(r.day) ?? 0) + (Number(r.now) - n1 / n) * (Number(r.right) - right / n));
  }
  if (weight === 0) return { nowN, otherN, nowShare: 0, otherShare: 0, gap: 0, z: 0 };
  const se = Math.sqrt(Math.max(variance, [...perDay.values()].reduce((sum, u) => sum + u * u, 0)));
  const nowShare = nowSum / weight;
  const otherShare = otherSum / weight;
  return { nowN, otherN, nowShare, otherShare, gap: nowShare - otherShare, z: se > 0 ? score / se : 0 };
}

interface Row extends Answer { first: boolean; day: string; level: Difficulty; topic: string; daysSince: number | undefined }

/**
 * Readable answers, oldest first. `daysSince` is the days since the student last practised one of its topics on an earlier date.
 * shortcut: only exercise answers are practice here, so a topic met in an exam meanwhile still counts as a break; add the exam
 * dates together with a new run of the simulation.
 */
export function toRows(answers: readonly Answer[]): Row[] {
  const practised = new Map<string, { last: string; before: string | undefined }>();
  const rows: Row[] = [];
  for (const a of [...answers].sort((x, y) => Date.parse(x.answeredAt) - Date.parse(y.answeredAt))) {
    const day = DATE.format(Date.parse(a.answeredAt));
    const earlier: string[] = [];
    for (const t of a.topicIds) {
      const p = practised.get(t);
      const before = p === undefined ? undefined : p.last < day ? p.last : p.before;
      practised.set(t, { last: day, before });
      if (before) earlier.push(before);
    }
    // An unreadable answer is stored as `correct: false`, but it is not a wrong answer; the student did practise.
    if (a.status !== 'GRADED') continue;
    const last = earlier.sort().at(-1);
    rows.push({
      // Exercises without a topic have nothing in common, so each stands alone and none is compared with another.
      ...a, first: a.attemptNo === 1, day, level: a.difficulty ?? 'medium', topic: [...a.topicIds].sort().join('+') || a.exerciseId,
      daysSince: last === undefined ? undefined : (Date.parse(day) - Date.parse(last)) / 86_400_000,
    });
  }
  return rows;
}

interface Measures {
  firstTries: number;
  improving: Gap;
  forgetting: Gap;
  forgettingByLevel: Gap;
  tooFast: Gap;
  fastWrong: string[];
  hints: { right: number; withHint: number; topicId: string | undefined };
  mistakes: Mistakes;
}

/** `wrong` counts the published exercises answered wrong at least once, `repaired` those of them that are right now. */
interface Mistakes { wrong: number; repaired: number }

/** The latest readable answer decides. /mistakes also leaves out premium exercises without access, which adaptive cannot see. */
function countMistakes(rows: readonly Row[]): Mistakes {
  const wrong = [...groupBy(rows.filter((r) => r.published), (r) => r.exerciseId).values()].filter((own) => own.some((r) => !r.correct));
  return { wrong: wrong.length, repaired: wrong.filter((own) => own.at(-1)?.correct).length };
}

const openAndRepaired = ({ wrong, repaired }: Mistakes) => ({ open: wrong - repaired, repaired });

export function measure(rows: readonly Row[]): Measures {
  const tries = rows.filter((r) => r.first);
  const observe = (now: (r: Row) => boolean | undefined, stratum: (r: Row) => string): Observation[] =>
    tries.flatMap((r) => {
      const n = now(r);
      return n === undefined ? [] : [{ now: n, right: r.correct, stratum: stratum(r), day: r.day }];
    });
  const byTopic = (r: Row) => `${r.topic}|${r.level}`;

  // Later half against earlier half of each topic, so a new or harder topic cannot look like a change in the student.
  const later = new Set([...groupBy(tries, (r) => r.topic).values()].flatMap((own) => own.slice(Math.ceil(own.length / 2))));
  // Hinted and unhinted answers stay apart: starting to use hints is not getting better.
  const improving = compare(observe((r) => later.has(r), (r) => `${byTopic(r)}|${r.hintsUsed > 0}`));

  // The review rule sends a topic away only after right answers, so inside a topic the answers before a break are picked for
  // being right and the first ones after it look worse by themselves. Across topics the same rule makes breaks look better.
  // A claim needs both views (LIMITS).
  const broke = (r: Row) => (r.daysSince === undefined ? undefined : r.daysSince >= LIMITS.breakDays ? true : r.daysSince <= LIMITS.recentDays ? false : undefined);

  const median = new Map([...groupBy(tries.filter((r) => r.durationSec > 0), (r) => r.level)].map(([level, own]) => [level, medianOf(own.map((r) => r.durationSec))]));
  const fast = (r: Row) => (r.durationSec > 0 ? r.durationSec < (median.get(r.level) ?? 0) * LIMITS.fastShare : undefined);

  const rightTries = tries.filter((r) => r.correct).slice(-LIMITS.hintWindow);
  const hinted = rightTries.filter((r) => r.hintsUsed > 0);
  return {
    firstTries: tries.length,
    improving,
    forgetting: compare(observe(broke, byTopic)),
    forgettingByLevel: compare(observe(broke, (r) => r.level)),
    tooFast: compare(observe(fast, (r) => r.level)),
    fastWrong: tries.filter((r) => !r.correct && fast(r)).map((r) => r.exerciseId),
    hints: {
      right: rightTries.length, withHint: hinted.length,
      topicId: [...groupBy(hinted.flatMap((r) => r.topicIds), (t) => t)].sort((a, b) => b[1].length - a[1].length)[0]?.[0],
    },
    mistakes: countMistakes(rows),
  };
}

/** The lower end of the Wilson interval of a share. */
export function wilsonLow(k: number, n: number, z: number): number {
  if (n === 0) return 0;
  const p = k / n;
  return (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
}

const holds = (g: Gap, sign: 1 | -1) => Math.min(g.nowN, g.otherN) >= LIMITS.minSide && sign * g.gap >= LIMITS.minGap && sign * g.z >= LIMITS.z;

type Claim = 'IMPROVING' | 'FORGETTING' | 'TOO_FAST' | 'HINTS';
export function claims(m: Measures): Claim[] {
  const out: Claim[] = [];
  if (holds(m.improving, 1)) out.push('IMPROVING');
  if (holds(m.forgetting, -1) && -m.forgettingByLevel.z >= LIMITS.zForgettingByLevel) out.push('FORGETTING');
  if (holds(m.tooFast, -1)) out.push('TOO_FAST');
  if (m.hints.right >= LIMITS.minFacts && wilsonLow(m.hints.withHint, m.hints.right, LIMITS.z) > LIMITS.hintShare) out.push('HINTS');
  return out;
}

type Finding =
  | { code: 'IMPROVING' | 'FORGETTING' | 'TOO_FAST'; kind: 'claim'; now: number; other: number; answers: number; topicId?: string; exerciseIds?: string[] }
  | { code: 'HINTS'; kind: 'claim'; withHint: number; right: number; topicId: string | undefined }
  | { code: 'REVIEW_DUE'; kind: 'fact'; topicId: string; count: number }
  | { code: 'OPEN_MISTAKES'; kind: 'fact'; open: number; wrong: number };

/**
 * At most three. A claim beats a fact. Order: the good news, then the claims with the most direct action, then facts with
 * something to do. The order is fixed, not by size, so the cards do not change places from day to day.
 */
function findingsOf(m: Measures, due: readonly string[]): Finding[] {
  const found = new Set(claims(m));
  const out: Finding[] = [];
  const gap = (g: Gap) => ({ kind: 'claim' as const, now: round4(g.nowShare), other: round4(g.otherShare), answers: g.nowN + g.otherN });
  if (found.has('IMPROVING')) out.push({ code: 'IMPROVING', ...gap(m.improving) });
  if (found.has('FORGETTING')) out.push({ code: 'FORGETTING', ...gap(m.forgetting), ...(due[0] === undefined ? {} : { topicId: due[0] }) });
  if (found.has('TOO_FAST')) out.push({ code: 'TOO_FAST', ...gap(m.tooFast), exerciseIds: m.fastWrong.slice(-FAST_WRONG) });
  if (found.has('HINTS')) out.push({ code: 'HINTS', kind: 'claim', ...m.hints });
  if (m.firstTries >= LIMITS.minFacts) {
    if (due[0] !== undefined && !found.has('FORGETTING')) out.push({ code: 'REVIEW_DUE', kind: 'fact', topicId: due[0], count: due.length });
    const open = m.mistakes.wrong - m.mistakes.repaired;
    if (open > 0) out.push({ code: 'OPEN_MISTAKES', kind: 'fact', open, wrong: m.mistakes.wrong });
  }
  return out.slice(0, 3);
}

/** The counts of the page beside the findings: readable answers only. */
interface TopicCounts { answers: number; firstTries: number; right: number; rightWithHint: number; mistakes: { open: number; repaired: number }; lastFive: boolean[] }

export const NO_ANSWERS: TopicCounts = { answers: 0, firstTries: 0, right: 0, rightWithHint: 0, mistakes: { open: 0, repaired: 0 }, lastFive: [] };

function countTopic(own: readonly Row[]): TopicCounts {
  const tries = own.filter((r) => r.first);
  const right = tries.filter((r) => r.correct);
  return {
    answers: own.length, firstTries: tries.length, right: right.length,
    rightWithHint: right.filter((r) => r.hintsUsed > 0).length,
    mistakes: openAndRepaired(countMistakes(own)),
    lastFive: own.slice(-5).map((r) => r.correct),
  };
}

/** First tries of one level. Groups are counted back from the newest answer, so the oldest that fill no group are left out. */
function countLevel(difficulty: Difficulty, rows: readonly Row[]) {
  const tries = rows.filter((r) => r.first && r.level === difficulty);
  const rightIn = (own: readonly Row[]) => own.filter((r) => r.correct).length;
  const groups: { until: string; right: number }[] = [];
  for (let end = tries.length; end >= GROUP; end -= GROUP) groups.unshift({ until: tries[end - 1]?.day ?? '', right: rightIn(tries.slice(end - GROUP, end)) });
  return { difficulty, firstTries: tries.length, right: rightIn(tries), groups };
}

/** `due` are the topics to review now, longest due first. */
export function insights(answers: readonly Answer[], due: readonly string[]) {
  const rows = toRows(answers);
  const m = measure(rows);
  const byTopic = groupBy(rows.flatMap((row) => row.topicIds.map((topicId) => ({ topicId, row }))), (r) => r.topicId);
  return {
    firstTries: m.firstTries,
    findings: findingsOf(m, due),
    levels: DIFFICULTY_LEVELS.map((d) => countLevel(d, rows)),
    mistakes: openAndRepaired(m.mistakes),
    topics: new Map([...byTopic].map(([topicId, own]) => [topicId, countTopic(own.map((r) => r.row))])),
  };
}

const round4 = (x: number) => Math.round(x * 1e4) / 1e4;

function groupBy<T>(rows: Iterable<T>, key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const r of rows) {
    const own = out.get(key(r));
    if (own) own.push(r);
    else out.set(key(r), [r]);
  }
  return out;
}

function medianOf(values: number[]): number {
  const v = values.sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 === 1 ? (v[mid] ?? 0) : ((v[mid - 1] ?? 0) + (v[mid] ?? 0)) / 2;
}
