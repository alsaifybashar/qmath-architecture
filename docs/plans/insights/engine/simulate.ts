// node simulate.ts [seeds=1000]   Prints the tables of report.md. Needs Node 22.18+ (runs TypeScript directly).
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { claims, compare, insights, LIMITS, measure, toRows, type Claim, type Limits, type Row } from './insights.ts';
import { BKT, hintedEvidence, traceMastery } from './bkt.ts';
import { HARSH, PROFILES, simulate, THIN, WORLD, type Profile } from './students.ts';

const SEEDS = Number(process.argv[2] ?? workerData?.seeds ?? 1000);
const SIZES = [20, 50, 100, 300, 1000];
const WORLDS = { base: WORLD, harsh: HARSH, thin: THIN };
type WorldName = keyof typeof WORLDS;

/** What is really true of a student. Everything else that is claimed is false. */
const TRUTH: Record<string, readonly Profile[]> = {
  IMPROVING: ['improving', 'improvingHarder', 'spacer', 'mixedSpacing'],
  DECLINING: ['declining', 'forgetting'],
  FORGETTING: ['forgetting'],
  TOO_FAST: ['rushing'],
  HINTS: ['hintReliant', 'startsHints'],
  SPACING: ['spacer', 'mixedSpacing'],
};
const LEVEL_VIEW: Record<string, Limits> = Object.fromEntries([-9, 0, 1, 1.64].flatMap((v) => [1.96, 2.33].map((z) => [`level ${v}, z ${z}`, { ...LIMITS, z, zForgettingByLevel: v }])));
const MIN_GAP: Record<string, Limits> = Object.fromEntries([0, 0.05, 0.1, 0.15].map((g) => [`gap ${g}`, { ...LIMITS, minGap: g }]));
const SWEEP: Record<string, Limits> = Object.fromEntries(
  [1.64, 1.96, 2.33, 2.58, 3].flatMap((z) => [5, 10, 20].map((minSide) => [`${z}/${minSide}`, { ...LIMITS, z, minSide }])),
);

/** The plan's rules as written: last 20 against 20 before, breaks against the rest, all within difficulty, |z| >= 2.58, 10 a side. */
function planned(rows: Row[]): string[] {
  const tries = rows.filter((r) => r.first);
  const test = (own: Row[], now: (r: Row, i: number) => boolean | undefined) => {
    // Every answer its own cluster: no allowance for correlation, as in the plan.
    const g = compare(own.flatMap((r, i) => (now(r, i) === undefined ? [] : [{ now: now(r, i) as boolean, right: r.correct, stratum: r.level, day: String(i) }])));
    return Math.min(g.nowN, g.otherN) < 10 || Math.abs(g.z) < 2.58 ? 0 : Math.sign(g.z);
  };
  const out: string[] = [];
  const window = tries.slice(-40);
  const trend = window.length < 40 ? 0 : test(window, (_, i) => i >= 20);
  if (trend > 0) out.push('IMPROVING');
  if (trend < 0) out.push('DECLINING');
  if (test(tries, (r) => (r.daysSince === undefined ? undefined : r.daysSince >= 14)) < 0) out.push('FORGETTING');
  const times = tries.map((r) => r.durationSec).filter((s) => s > 0).sort((a, b) => a - b);
  const half = (times[times.length >> 1] ?? 0) / 2;
  if (test(tries, (r) => (r.durationSec > 0 ? r.durationSec < half : undefined)) < 0) out.push('TOO_FAST');
  const days = new Map<string, Set<string>>();
  for (const r of rows) days.set((r.topicIds[0] as string), (days.get((r.topicIds[0] as string)) ?? new Set()).add(r.day));
  const spacing = test(tries, (r) => { const n = days.get((r.topicIds[0] as string))?.size ?? 0; return n >= 3 ? true : n === 1 ? false : undefined; });
  if (spacing > 0) out.push('SPACING');
  return out;
}

const LOOK_Z = [1.96, 2.33, 2.58];
interface Job { world: WorldName; profile: Profile; n: number; from: number; to: number; looks: boolean }
type Counts = Record<string, number>;

function run(job: Job): Counts {
  const c: Counts = {};
  const add = (k: string, by = 1) => (c[k] = (c[k] ?? 0) + by);
  const isTrue = (code: string) => TRUTH[code]?.includes(job.profile) ?? false;
  for (let seed = job.from; seed < job.to; seed++) {
    const s = simulate(job.profile, job.n, seed, WORLDS[job.world]);
    if (job.looks) {
      const ever = new Set<string>();
      for (let k = 20; k <= s.answers.length; k += job.n / 30) {
        const m = measure(s.answers.slice(0, k));
        for (const z of LOOK_Z) if (claims(m, { ...LIMITS, z }).some((code) => !isTrue(code))) ever.add(`ever${z}`);
      }
      add('students');
      for (const k of ever) add(k);
      continue;
    }
    add('students');
    const m = measure(s.answers);
    const rows = toRows(s.answers);
    const variants: Record<string, string[]> = { plan: planned(rows), new: claims(m), ...(job.world === 'base' ? Object.fromEntries(Object.entries({ ...SWEEP, ...LEVEL_VIEW, ...MIN_GAP }).map(([k, l]) => [k, claims(m, l) as string[]])) : {}) };
    for (const [v, codes] of Object.entries(variants)) {
      for (const code of codes) add(`${v}:${code}`);
      if (codes.some((x) => !isTrue(x))) add(`${v}:false`);
    }
    const tries = rows.filter((r) => r.first);
    for (const w of [20, 50, 100, 0]) {
      const size = w || Math.floor(tries.length / 2);
      const own = tries.slice(-2 * size);
      if (own.length < 2 * size) continue;
      const g = compare(own.map((r, i) => ({ now: i >= size, right: r.correct, stratum: r.level, day: r.day })));
      if (g.z >= LIMITS.z) add(`trend${w}up`);
      if (g.z <= -LIMITS.z) add(`trend${w}down`);
    }
    const onDays = new Map<string, Set<string>>();
    for (const r of rows) onDays.set((r.topicIds[0] as string), (onDays.get((r.topicIds[0] as string)) ?? new Set()).add(r.day));
    const spaced = compare(tries.flatMap((r) => { const d = onDays.get((r.topicIds[0] as string))?.size ?? 0; return d === 2 ? [] : [{ now: d >= 3, right: r.correct, stratum: r.level, day: r.day }]; }));
    if (Math.min(spaced.nowN, spaced.otherN) >= LIMITS.minSide) { add('spacingN'); add('spacingGap', spaced.gap); }
    add('cards', insights(s.answers, s.topics, s.today).findings.length);
    if (m.fastWrong.length >= 3) add('fastWrong3');
    if (m.mistakes.wrong > 0) { add('repairedShare', m.mistakes.repaired / m.mistakes.wrong); add('repairedN'); }
    // Topic direction: the last 5 first tries against the 5 before, and the mastery value over the last 5.
    let arrow = false;
    const byTopic = new Map<string, Row[]>();
    for (const r of rows) if (r.first) byTopic.set(r.topicIds[0] as string, [...(byTopic.get(r.topicIds[0] as string) ?? []), r]);
    for (const own of byTopic.values()) {
      if (own.length < 10) continue;
      const right = (x: Row[]) => x.filter((r) => r.correct).length;
      add('dirTopics');
      if (Math.abs(right(own.slice(-5)) - right(own.slice(-10, -5))) >= 2) { add('dirArrow'); arrow = true; }
      const trace = own.reduce<number[]>((t, r) => [...t, traceMastery(t.at(-1) as number, hintedEvidence(Number(r.correct), r.hintsUsed))], [BKT.prior]);
      if (Math.abs((trace.at(-1) as number) - (trace.at(-6) as number)) >= 0.2) add('dirMastery');
    }
    if (arrow) add('dirStudent');
  }
  return c;
}

if (!isMainThread) {
  parentPort?.on('message', (job: Job) => parentPort?.postMessage({ job, counts: run(job) }));
} else {
  const jobs: Job[] = [];
  const CHUNK = Math.max(1, Math.ceil(SEEDS / 10));
  const push = (world: WorldName, n: number, looks: boolean, seeds: number, profiles: readonly Profile[] = PROFILES) => {
    for (const profile of profiles) for (let from = 1; from <= seeds; from += CHUNK) jobs.push({ world, profile, n, from, to: Math.min(seeds + 1, from + CHUNK), looks });
  };
  for (const n of SIZES) push('base', n, false, SEEDS);
  for (const w of ['harsh', 'thin'] as const) for (const n of [300, 1000]) push(w, n, false, SEEDS);
  for (const n of [300, 900]) push('base', n, true, Math.ceil(SEEDS / 4));
  const total = new Map<string, Counts>();
  await Promise.all(Array.from({ length: Math.max(1, availableParallelism() - 4) }, () => new Promise<void>((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { seeds: SEEDS } });
    const next = () => { const j = jobs.pop(); if (j) w.postMessage(j); else void w.terminate().then(() => resolve()); };
    w.on('error', reject);
    w.on('message', ({ job, counts }: { job: Job; counts: Counts }) => {
      const key = `${job.world}|${job.n}|${job.profile}|${job.looks}`;
      const t = total.get(key) ?? {};
      for (const [k, v] of Object.entries(counts)) t[k] = (t[k] ?? 0) + v;
      total.set(key, t);
      next();
    });
    next();
  })));
  const get = (w: string, n: number, p: Profile, looks = false) => total.get(`${w}|${n}|${p}|${looks}`) ?? {};
  const pct = (w: string, n: number, p: Profile, k: string, looks = false) => { const c = get(w, n, p, looks); return (100 * (c[k] ?? 0)) / (c.students ?? 1); };
  const f = (x: number) => x.toFixed(1);
  const table = (title: string, head: string[], rows: string[][]) => console.log(`\n### ${title}\n| ${head.join(' | ')} |\n|${head.map(() => '---').join('|')}|\n${rows.map((r) => `| ${r.join(' | ')} |`).join('\n')}`);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const old = PROFILES.filter((p) => p !== 'new');
  const DETECT: [string, Profile][] = [['IMPROVING', 'improving'], ['IMPROVING', 'mixedSpacing'], ['IMPROVING', 'improvingHarder'], ['FORGETTING', 'forgetting'], ['TOO_FAST', 'rushing'], ['HINTS', 'hintReliant'], ['HINTS', 'startsHints'], ['DECLINING', 'declining'], ['SPACING', 'mixedSpacing']];
  console.log(`${SEEDS} students per profile and size`);
  for (const v of ['plan', 'new']) {
    table(`Detection, % of students (${v})`, ['finding', 'student', ...SIZES.map(String)], DETECT.filter(([code]) => v === 'plan' ? code !== 'HINTS' : code !== 'DECLINING' && code !== 'SPACING').map(([code, p]) => [code, p, ...SIZES.map((n) => f(pct('base', n, p, `${v}:${code}`)))]));
    table(`At least one false finding, % of students (${v})`, ['student', ...SIZES.map(String)], [...PROFILES.map((p) => [p, ...SIZES.map((n) => f(pct('base', n, p, `${v}:false`)))]), ['mean', ...SIZES.map((n) => f(mean(old.map((p) => pct('base', n, p, `${v}:false`)))))]]);
  }
  table('False rate by finding at 1000 answers, mean and worst profile (new / plan)', ['finding', 'new mean', 'new worst', 'plan mean', 'plan worst'], Object.keys(TRUTH).map((code) => {
    const ps = old.filter((p) => !TRUTH[code]?.includes(p));
    return [code, ...['new', 'plan'].flatMap((v) => { const x = ps.map((p) => pct('base', 1000, p, `${v}:${code}`)); return [f(mean(x)), f(Math.max(...x))]; })];
  }));
  const four: [Claim, Profile][] = [['IMPROVING', 'improving'], ['FORGETTING', 'forgetting'], ['TOO_FAST', 'rushing'], ['HINTS', 'hintReliant']];
  for (const n of [100, 300, 1000]) table(`Threshold sweep at ${n} answers`, ['z / min per side', 'any false, mean', 'any false, worst', ...four.map(([c]) => c)], Object.keys(SWEEP).map((k) => { const x = old.map((p) => pct('base', n, p, `${k}:false`)); return [k, f(mean(x)), f(Math.max(...x)), ...four.map(([c, p]) => f(pct('base', n, p, `${k}:${c}`)))]; }));
  table('Other worlds: any false (mean, worst) and detection, new rules', ['world', 'answers', 'mean', 'worst', ...four.map(([c]) => c)], (['base', 'harsh', 'thin'] as const).flatMap((w) => [300, 1000].map((n) => { const x = old.map((p) => pct(w, n, p, 'new:false')); return [w, String(n), f(mean(x)), f(Math.max(...x)), ...four.map(([c, p]) => f(pct(w, n, p, `new:${c}`)))]; })));
  table('Forgetting at 1000 answers by how far the level view must agree (-9 is not asked)', ['rule', 'detection', 'false, steady', 'false, declining'], Object.keys(LEVEL_VIEW).map((k) => [k, ...(['forgetting', 'steady', 'declining'] as const).map((p) => f(pct('base', 1000, p, `${k}:FORGETTING`)))]));
  table('Smallest difference shown (z 2.33): any false (mean, worst) and detection', ['minGap', 'answers', 'mean', 'worst', ...four.map(([c]) => c)], Object.keys(MIN_GAP).flatMap((k) => [300, 1000].map((n) => { const x = old.map((p) => pct('base', n, p, `${k}:false`)); return [k, String(n), f(mean(x)), f(Math.max(...x)), ...four.map(([c, p]) => f(pct('base', n, p, `${k}:${c}`)))]; })));
  const trendOf = (n: number, w: number, p: Profile, way: string) => f(pct('base', n, p, `trend${w}${way}`));
  table('Trend by window: last N first tries against the N before, same level, z 2.33 (up / down)', ['answers', 'window', 'improving up', 'improvingHarder up', 'declining down', 'steady up/down', 'stuck up/down', 'startsHints up/down'], [300, 1000].flatMap((n) => [20, 50, 100, 0].map((w) => [String(n), w ? String(w) : 'half', trendOf(n, w, 'improving', 'up'), trendOf(n, w, 'improvingHarder', 'up'), trendOf(n, w, 'declining', 'down'), ...(['steady', 'stuck', 'startsHints'] as const).map((p) => `${trendOf(n, w, p, 'up')} / ${trendOf(n, w, p, 'down')}`)])));
  table('Spacing as planned: topics with 3+ days against 1 day, 1000 answers', ['student', 'true effect', 'has 10 a side, %', 'mean gap, points'], (['steady', 'stuck', 'crammer', 'mixedSpacing', 'spacer'] as const).map((p) => { const c = get('base', 1000, p); return [p, TRUTH.SPACING?.includes(p) ? 'better' : 'none', f(pct('base', 1000, p, 'spacingN')), f((100 * (c.spacingGap ?? 0)) / (c.spacingN ?? 1))]; }));
  table('A false claim at any of 30 visits', ['answers in total', 'z', 'mean', 'worst'], [300, 900].flatMap((n) => LOOK_Z.map((z) => { const x = old.map((p) => pct('base', n, p, `ever${z}`, true)); return [String(n), String(z), f(mean(x)), f(Math.max(...x))]; })));
  const st = (n: number, k: string, by: string) => { const c = get('base', n, 'steady'); return f((100 * (c[k] ?? 0)) / (c[by] ?? 1)); };
  for (const n of [100, 300, 1000]) console.log(`steady, ${n} answers: >=3 fast wrong answers ${st(n, 'fastWrong3', 'students')} % of students; mistakes repaired ${st(n, 'repairedShare', 'repairedN')} %; of topics with 10+ tries: arrow (last 5 v 5 before, 2+ answers) ${st(n, 'dirArrow', 'dirTopics')} %, mastery moved 0.2+ ${st(n, 'dirMastery', 'dirTopics')} %; students with a false arrow ${st(n, 'dirStudent', 'students')} %; cards ${((get('base', n, 'steady').cards ?? 0) / SEEDS).toFixed(2)}`);
}
