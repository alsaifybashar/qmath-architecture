import type { GamificationComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';
import { z } from 'zod';

type Schemas = GamificationComponents['schemas'];
export type Biome = Schemas['Biome'];
export type Island = Schemas['Island'];
export type IslandTopic = Schemas['IslandTopic'];
export type IslandSummary = Schemas['IslandSummary'];
export type IslandReview = Schemas['IslandReview'];
export type FocusSession = Schemas['FocusSession'];
export type Progress = Schemas['Progress'];

export const MAX_LEVEL = 7;
export const DEFAULT_GOAL = 40;
export const BIOMES: readonly Biome[] = ['tropical', 'winter', 'volcano', 'crystal', 'mountain', 'autumn'];
/** The progress page shows 53 weeks. */
export const PROGRESS_DAYS = 371;

const DAY_MS = 86_400_000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The day boundary of islands (ADR-0059), the same as the planner's. */
export const stockholmDate = (ms: number): string => new Date(ms).toLocaleDateString('sv-SE', { timeZone: 'Europe/Stockholm' });
export const addDays = (day: string, n: number): string => iso(utc(day) + n * DAY_MS);
/** The Monday of the week of `day`. */
export const weekStart = (day: string): string => addDays(day, -((new Date(utc(day)).getUTCDay() + 6) % 7));

export const islandLevel = (xp: number, xpPerLevel: number): number => Math.min(MAX_LEVEL, 1 + Math.floor(xp / xpPerLevel));
/** Focus sessions and planner items together give at most half a goal per day. */
export const selfReportedMax = (xpPerLevel: number): number => Math.floor(xpPerLevel / 2);
export const focusXp = (minutes: number): number => Math.floor(minutes / 3);

/** Steps through all biomes in six weeks, from a start that differs between students. */
export function biomeOf(userId: string, week: string): Biome {
  const offset = [...userId].reduce((sum, c) => sum + c.charCodeAt(0), 0);
  return BIOMES[(Math.floor(utc(week) / (7 * DAY_MS)) + offset) % BIOMES.length] as Biome;
}

const goalSchema = z.strictObject({ dailyXp: z.union([z.literal(20), z.literal(40), z.literal(70)]) });
const focusSchema = z.strictObject({
  minutes: z.union([z.literal(15), z.literal(25), z.literal(45), z.literal(60), z.literal(90)]),
  topicId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/).optional(),
});

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return result.data;
}
export const parseGoal = (input: unknown) => parse(goalSchema, input);
export const parseFocus = (input: unknown) => parse(focusSchema, input);

export function parseWeek(value: string): string {
  const real = /^[12]\d{3}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(utc(value)) && iso(utc(value)) === value;
  if (!real || weekStart(value) !== value) throw problems.validationFailed([{ path: 'weekStart', message: 'Must be the date of a Monday' }]);
  return value;
}

export interface IslandRow {
  week_start: string;
  biome: Biome;
  xp: number;
  xp_per_level: number;
}

export interface FocusRow {
  session_id: string;
  topic_id: string | null;
  started_at: Date;
  ends_at: Date;
}

export const toFocus = (row: FocusRow): FocusSession => ({
  sessionId: row.session_id,
  startedAt: row.started_at.toISOString(),
  endsAt: row.ends_at.toISOString(),
  ...(row.topic_id === null ? {} : { topicId: row.topic_id }),
});

export const toSummary = (row: IslandRow & { focus_min: number }): IslandSummary => ({
  weekStart: row.week_start,
  biome: row.biome,
  xp: row.xp,
  xpPerLevel: row.xp_per_level,
  level: islandLevel(row.xp, row.xp_per_level),
  focusMin: row.focus_min,
});
