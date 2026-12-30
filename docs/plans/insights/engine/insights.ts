/**
 * Prototype of adaptive/engine/insights.ts: a student's answers in, findings out. Pure. When it moves into the repo, change
 * `Difficulty` to the type from '@qmath/contracts/events/difficulty'.
 * The constants come from simulate.ts (see report.md); change them only together with a new run.
 */
// The date of review.ts `stockholmDate`, with one formatter: that function builds a new one per call, about 1 s for 1,000 answers.
const DATE = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm' });

export interface Answer {
  exerciseId: string;
  topicIds: readonly string[];
  /** null counts as medium, as in domain/level.ts. */
  difficulty: 'easy' | 'medium' | 'hard' | null;
  answeredAt: string;
  status: string;
  correct: boolean;
  /** 0 is not measured. */
  durationSec: number;
  hintsUsed: number;
  /**
   * The number of this answer among all the student's answers to the exercise. Without it the first one in the list counts as
   * the first try, which is wrong once the reader cuts the history at 1,000 answers.
   */
  attemptNo?: number;
}

export interface TopicState { topicId: string; mastery: number; reviewDate: string }

export const LIMITS = {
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

/** One answer in a comparison. `now` is the situation the claim is about. */
export interface Observation { now: boolean; right: boolean; stratum: string; day: string }
export interface Gap { nowN: number; otherN: number; nowShare: number; otherShare: number; gap: number; z: number }

/**
 * Compares the share of right answers in two situations, only inside a stratum: a stratum seen in one situation says nothing
 * and is left out. `gap` is the Mantel-Haenszel risk difference. `z` divides by the larger of the Cochran-Mantel-Haenszel
 * error and an error clustered by study day, as the answers of one day rise and fall together.
 */
export function compare(rows: readonly Observation[]): Gap {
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

export interface Row extends Answer { first: boolean; day: string; level: string; topic: string; daysSince: number | undefined }

/** Readable answers, oldest first. `daysSince` is the days since the student last practised one of its topics on an earlier date. */
export function toRows(answers: readonly Answer[]): Row[] {
  const seen = new Set<string>();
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
    const first = a.attemptNo === undefined ? !seen.has(a.exerciseId) : a.attemptNo === 1;
    seen.add(a.exerciseId);
    // An unreadable answer is stored as `correct: false`, but it is not a wrong answer; the student did practise.
    if (a.status !== 'GRADED') continue;
    const last = earlier.sort().at(-1);
    rows.push({
      ...a, first, day, level: a.difficulty ?? 'medium', topic: [...a.topicIds].sort().join('+'),
      daysSince: last === undefined ? undefined : (Date.parse(day) - Date.parse(last)) / 86_400_000,
    });
  }
  return rows;
}

export interface Measures {
  firstTries: number;
  improving: Gap;
  forgetting: Gap;
  forgettingByLevel: Gap;
  tooFast: Gap;
  fastWrong: string[];
  hints: { right: number; withHint: number; topicId: string | undefined };
  mistakes: { wrong: number; repaired: number };
}

export function measure(answers: readonly Answer[]): Measures {
  const rows = toRows(answers);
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
  const byExercise = [...groupBy(rows, (r) => r.exerciseId).values()].filter((own) => own.some((r) => !r.correct));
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
    // The latest answer decides, as on /mistakes.
    mistakes: { wrong: byExercise.length, repaired: byExercise.filter((own) => own.at(-1)?.correct).length },
  };
}

/** The lower end of the Wilson interval of a share. */
export function wilsonLow(k: number, n: number, z: number): number {
  if (n === 0) return 0;
  const p = k / n;
  return (p + (z * z) / (2 * n) - z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / (1 + (z * z) / n);
}

export type Limits = { [K in 'z' | 'minSide' | 'minGap' | 'zForgettingByLevel']: number };
const holds = (g: Gap, sign: 1 | -1, l: Limits) => Math.min(g.nowN, g.otherN) >= l.minSide && sign * g.gap >= l.minGap && sign * g.z >= l.z;

export type Claim = 'IMPROVING' | 'FORGETTING' | 'TOO_FAST' | 'HINTS';
export function claims(m: Measures, l: Limits = LIMITS): Claim[] {
  const out: Claim[] = [];
  if (holds(m.improving, 1, l)) out.push('IMPROVING');
  if (holds(m.forgetting, -1, l) && -m.forgettingByLevel.z >= l.zForgettingByLevel) out.push('FORGETTING');
  if (holds(m.tooFast, -1, l)) out.push('TOO_FAST');
  if (m.hints.right >= LIMITS.minFacts && wilsonLow(m.hints.withHint, m.hints.right, l.z) > LIMITS.hintShare) out.push('HINTS');
  return out;
}

export type Finding =
  | { code: 'IMPROVING' | 'FORGETTING' | 'TOO_FAST'; kind: 'claim'; now: number; other: number; answers: number; topicId?: string; exerciseIds?: string[] }
  | { code: 'HINTS'; kind: 'claim'; withHint: number; right: number; topicId: string | undefined }
  | { code: 'REVIEW_DUE'; kind: 'fact'; topicId: string; count: number }
  | { code: 'OPEN_MISTAKES'; kind: 'fact'; open: number; wrong: number };

/**
 * At most three. A claim beats a fact. Order: the good news, then the claims with the most direct action, then facts with
 * something to do. The order is fixed, not by size, so the cards do not change places from day to day.
 */
export function insights(answers: readonly Answer[], topics: readonly TopicState[], today: string): { firstTries: number; findings: Finding[] } {
  const m = measure(answers);
  const found = new Set(claims(m));
  const due = topics.filter((t) => t.reviewDate <= today).sort((a, b) => a.reviewDate.localeCompare(b.reviewDate));
  const out: Finding[] = [];
  const gap = (g: Gap) => ({ kind: 'claim' as const, now: g.nowShare, other: g.otherShare, answers: g.nowN + g.otherN });
  if (found.has('IMPROVING')) out.push({ code: 'IMPROVING', ...gap(m.improving) });
  if (found.has('FORGETTING')) out.push({ code: 'FORGETTING', ...gap(m.forgetting), ...(due[0] ? { topicId: due[0].topicId } : {}) });
  if (found.has('TOO_FAST')) out.push({ code: 'TOO_FAST', ...gap(m.tooFast), exerciseIds: m.fastWrong });
  if (found.has('HINTS')) out.push({ code: 'HINTS', kind: 'claim', ...m.hints });
  if (m.firstTries >= LIMITS.minFacts) {
    if (due[0] && !found.has('FORGETTING')) out.push({ code: 'REVIEW_DUE', kind: 'fact', topicId: due[0].topicId, count: due.length });
    const open = m.mistakes.wrong - m.mistakes.repaired;
    if (open > 0) out.push({ code: 'OPEN_MISTAKES', kind: 'fact', open, wrong: m.mistakes.wrong });
  }
  return { firstTries: m.firstTries, findings: out.slice(0, 3) };
}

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
