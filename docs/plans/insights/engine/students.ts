// Synthetic students. All randomness comes from one seeded generator, so every number in report.md can be reproduced.
import type { Answer } from './insights.ts';
import { BKT, hintedEvidence, traceMastery } from './bkt.ts';
import { reviewDate, type PracticeDay } from './review.ts';
import { STRONG, targetLevel, WEAK, type Difficulty } from './level.ts';

export const PROFILES = ['steady', 'stuck', 'improving', 'improvingHarder', 'declining', 'forgetting', 'rushing', 'hintReliant', 'startsHints', 'crammer', 'spacer', 'mixedSpacing', 'new'] as const;
export type Profile = (typeof PROFILES)[number];

/** How strongly answers hang together (logit sd), and how many exercises a topic has. */
export interface World { topicSd: number; itemSd: number; daySd: number; perLevel: number }
export const WORLD: World = { topicSd: 0.7, itemSd: 0.5, daySd: 0.3, perLevel: 8 };
export const HARSH: World = { topicSd: 1, itemSd: 0.8, daySd: 0.6, perLevel: 8 };
export const THIN: World = { ...WORLD, perLevel: 3 };

export function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { u, n: () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u()) };
}

const LEVELS: readonly Difficulty[] = ['easy', 'medium', 'hard'];
const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5);
const TOPICS = 40;
const isoDay = (d: number) => new Date(START + d * DAY).toISOString().slice(0, 10);

interface TopicSim { id: string; b: number; mastery: number; misses: number; days: Map<number, boolean>; first: number; spaced: boolean; quota: number; reviewOn: string }

export interface Student { answers: Answer[]; topics: { topicId: string; mastery: number; reviewDate: string }[]; today: string }

export function simulate(profile: Profile, n: number, seed: number, w: World = WORLD): Student {
  const r = rng(seed * 7919 + PROFILES.indexOf(profile) * 104729 + 13);
  if (profile === 'new') n = 8;
  const base = profile === 'stuck' ? -0.9 + 0.3 * r.n() : 0.5 + 0.6 * r.n();
  const pace = Math.log(90) + 0.3 * r.n();
  const hintP = profile === 'hintReliant' ? 0.7 : 0.05 + 0.2 * r.u();
  const items = new Map<string, number>();
  // Later topics of a course are harder (up to 0.8 logit), whatever level their exercises have.
  const topics: TopicSim[] = Array.from({ length: TOPICS }, (_, i) => ({
    id: `T${String(i).padStart(2, '0')}`, b: w.topicSd * r.n() + 0.4 - (0.8 * i) / TOPICS, mastery: BKT.prior, misses: 0, days: new Map(), first: 0, spaced: r.u() < 0.5, quota: r.u() < 0.4 ? 3 + Math.floor(r.u() * 4) : 8 + Math.floor(r.u() * 8), reviewOn: '',
  }));
  const answers: Answer[] = [];
  const wrongOpen: { id: string; t: TopicSim; d: Difficulty }[] = [];
  let day = 0;
  let current = 0;
  while (answers.length < n) {
    const mood = w.daySd * r.n();
    const today = isoDay(day);
    let count = 3 + Math.floor(r.u() * 11);
    const seenToday = new Map<string, number>();
    let clock = START + day * DAY + 15 * 3_600_000;
    let topic: TopicSim | undefined;
    while (count-- > 0 && answers.length < n) {
      const time = answers.length / n;
      const retry = wrongOpen.length > 0 && r.u() < 0.2 ? wrongOpen.splice(Math.floor(r.u() * wrongOpen.length), 1)[0] : undefined;
      // Blocks of the same topic within a day: that is what makes answers correlated.
      if (!topic || r.u() < 0.2) {
        const met = topics.slice(0, current + 1);
        const due = met.filter((t) => t.mastery >= STRONG && t.reviewOn !== '' && t.reviewOn <= today);
        const weak = met.filter((t) => t.mastery < WEAK && t.first > 0).sort((a, b) => a.mastery - b.mastery);
        const x = r.u();
        const spacing = profile === 'spacer' || (profile === 'mixedSpacing' && r.u() < 0.5);
        const back = met.filter((t) => t.days.size > 0 && t.days.size < 5 && (profile === 'spacer' || t.spaced));
        if (spacing && back.length > 0 && x < 0.6) topic = back[Math.floor(r.u() * back.length)];
        else if (profile !== 'crammer' && due.length > 0 && x < 0.3) topic = due[Math.floor(r.u() * due.length)];
        else if (profile !== 'crammer' && weak.length > 0 && x < 0.5) topic = weak[0];
        else {
          topic = topics[current] as TopicSim;
          if (topic.first >= Math.min(topic.quota, w.perLevel * 3 - 2) && current < TOPICS - 1) topic = topics[++current] as TopicSim;
        }
      }
      const t = retry?.t ?? (topic as TopicSim);
      let level: Difficulty = targetLevel(t.mastery, t.misses);
      const mix = r.u();
      if (profile === 'improvingHarder') level = mix < 0.6 - 0.5 * time ? 'easy' : mix < 0.9 - 0.5 * time ? 'medium' : 'hard';
      else if (mix < 0.4) level = LEVELS[Math.floor(r.u() * 3)] as Difficulty; // lessons and free choice ignore the target level
      if (retry) level = retry.d;
      const fresh = Array.from({ length: w.perLevel }, (_, i) => i).filter((i) => !items.has(`${t.id}-${level}-${i}`));
      const k = fresh.length > 0 ? (fresh[Math.floor(r.u() * fresh.length)] as number) : Math.floor(r.u() * w.perLevel);
      const id = retry?.id ?? `${t.id}-${level}-${k}`;
      const isFirst = !items.has(id);
      if (isFirst) items.set(id, w.itemSd * r.n());
      const lastDay = Math.max(-1, ...[...t.days.keys()].filter((d) => d < day));
      const warm = seenToday.get(t.id) ?? 0;
      let logit = base + t.b + mood + (items.get(id) as number) + (level === 'easy' ? 1 : level === 'hard' ? -1 : 0);
      if (!isFirst) logit += 1.2; // the solution has been shown
      if (profile === 'improving') logit += Math.min(2, 0.15 * t.first) - 0.3 + 0.8 * Math.min(1, answers.length / 300);
      if (profile === 'improvingHarder') logit += -0.8 + 2.2 * time;
      if (profile === 'declining') logit += 0.8 - 1.6 * time;
      if (profile === 'forgetting' && lastDay >= 0 && day - lastDay >= 14) logit -= 1.8 * 0.7 ** warm;
      if ((profile === 'mixedSpacing' || profile === 'spacer') && t.days.size >= 2) logit += 1;
      const rush = profile === 'rushing' && r.u() < 0.3;
      if (rush) logit -= 1.6;
      const usesHint = r.u() < (profile === 'startsHints' && time > 0.5 ? 0.6 : hintP) * (level === 'hard' ? 1.3 : 1);
      if (usesHint) logit += 1;
      const correct = r.u() < 0.08 + 0.89 / (1 + Math.exp(-logit));
      const sec = Math.exp(pace + (level === 'hard' ? 0.35 : level === 'easy' ? -0.35 : 0) - 0.25 * (items.get(id) as number) + 0.5 * r.n()) * (rush ? 0.3 : 1) * (usesHint ? 1.2 : 1) * (r.u() < 0.05 ? 5 : 1);
      const status = r.u() < 0.03 ? 'UNDETERMINED' : 'GRADED';
      const ok = status === 'GRADED' && correct;
      const second = Math.min(TOPICS - 1, Number(t.id.slice(1)) + 1);
      answers.push({
        exerciseId: id, topicIds: k === 0 ? [t.id, `T${String(second).padStart(2, '0')}`] : [t.id], difficulty: k === 1 ? null : level, answeredAt: new Date(clock).toISOString(),
        status, correct: ok, durationSec: r.u() < 0.15 ? 0 : Math.min(3600, Math.max(1, Math.round(sec))), hintsUsed: usesHint ? 1 + Math.floor(r.u() * 3) : 0,
      });
      clock += sec * 1000 + 20_000;
      seenToday.set(t.id, warm + 1);
      if (!ok) wrongOpen.push({ id, t, d: level });
      if (isFirst) {
        t.first++;
        t.mastery = traceMastery(t.mastery, hintedEvidence(ok ? 1 : 0, ok ? answers.at(-1)?.hintsUsed : 0));
        t.misses = ok ? 0 : t.misses + 1;
      }
      t.days.set(day, (t.days.get(day) ?? false) || !ok);
      const days: PracticeDay[] = [...t.days].map(([d, failed]) => ({ day: isoDay(d), failed }));
      t.reviewOn = reviewDate(days, t.mastery);
    }
    day += 1 + Math.floor(-Math.log(1 - r.u()) * 1.2) + (r.u() < 0.03 ? 14 + Math.floor(r.u() * 21) : 0);
  }
  return {
    answers, today: isoDay(day),
    topics: topics.filter((t) => t.days.size > 0).map((t) => ({ topicId: t.id, mastery: t.mastery, reviewDate: t.reviewOn })),
  };
}
