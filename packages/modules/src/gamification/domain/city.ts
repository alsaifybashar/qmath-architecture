import type { GamificationComponents } from '@qmath/contracts/api';
import { problems } from '@qmath/server';
import { z } from 'zod';

type Schemas = GamificationComponents['schemas'];
export type City = Schemas['City'];
export type Achievement = Schemas['Achievement'];
export type PointsSummary = Schemas['PointsSummary'];
export type PlacementRequest = Schemas['PlacementRequest'];
type Bilingual = { en: string; sv: string };

/** Build-point cost per building type. Placement spends points only; growth (population, level) is the engine's. */
export const BUILDING_COST: Readonly<Record<string, number>> = { house: 10, park: 15, school: 30, library: 50 };

/** The grid is square and grows with the city: 8 x 8 at level 1, two more per level, at most 24 x 24. */
export function gridSize(level: number): number {
  return Math.min(8 + 2 * (level - 1), 24);
}

/** Definitions of the attainable achievements; the student's progress per ID is stored in `gamification.achievements`. */
export const ACHIEVEMENTS: readonly { achievementId: string; title: Bilingual; target: number }[] = [
  { achievementId: '01JG0A0000000000000000ACH1', title: { en: 'First lesson', sv: 'Första lektionen' }, target: 1 },
  { achievementId: '01JG0A0000000000000000ACH2', title: { en: '50 exercises', sv: '50 övningar' }, target: 50 },
  { achievementId: '01JG0A0000000000000000ACH3', title: { en: 'First exam passed', sv: 'Första godkända tentan' }, target: 1 },
  { achievementId: '01JG0A0000000000000000ACH4', title: { en: '7-day streak', sv: 'Svit på 7 dagar' }, target: 7 },
];

const placementSchema = z.strictObject({
  buildingType: z.string().max(64),
  x: z.number().int().min(0),
  y: z.number().int().min(0),
});

export function parsePlacement(input: unknown): PlacementRequest {
  const result = placementSchema.safeParse(input);
  if (!result.success) throw problems.validationFailed(result.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  if (BUILDING_COST[result.data.buildingType] === undefined) {
    throw problems.validationFailed([{ path: 'buildingType', message: 'Unknown building type' }]);
  }
  return result.data;
}

export interface CityRow {
  level: number;
  population: number;
  build_points: number;
  version: string;
}

export interface PlacementRow {
  building_type: string;
  x: number;
  y: number;
  created_at: Date;
}

/** A user whose city the `user.created` consumer has not seeded yet sees an empty level-1 city. */
export const EMPTY_CITY: CityRow = { level: 1, population: 0, build_points: 0, version: '0' };

/** Checks a placement against the grid, the free cell and the points. Throws 400 or 409; returns the cost. */
export function checkPlacement(city: CityRow, occupied: boolean, p: PlacementRequest): number {
  const size = gridSize(city.level);
  if (p.x >= size || p.y >= size) throw problems.validationFailed([{ path: p.x >= size ? 'x' : 'y', message: `Outside the ${size} x ${size} grid` }]);
  if (occupied) throw problems.conflict({ detail: 'The cell is taken' });
  const cost = BUILDING_COST[p.buildingType] ?? Infinity;
  if (city.build_points < cost) throw problems.conflict({ detail: 'Not enough build points' });
  return cost;
}

export function toCity(city: CityRow, placements: PlacementRow[]): City {
  return {
    level: city.level,
    population: city.population,
    buildPoints: city.build_points,
    buildings: placements.map((b) => ({ buildingType: b.building_type, x: b.x, y: b.y, placedAt: b.created_at.toISOString() })),
  };
}

export interface ProgressRow {
  achievement_id: string;
  progress: number;
  unlocked_at: Date | null;
}

export function toAchievements(rows: ProgressRow[]): Achievement[] {
  const byId = new Map(rows.map((r) => [r.achievement_id, r]));
  return ACHIEVEMENTS.map((a) => {
    const row = byId.get(a.achievementId);
    return {
      achievementId: a.achievementId,
      title: a.title,
      ...(row?.unlocked_at ? { unlockedAt: row.unlocked_at.toISOString() } : {}),
      progress: { current: Math.min(row?.progress ?? 0, a.target), target: a.target },
    };
  });
}

export function toPoints(rows: { source: string; points: number }[]): PointsSummary {
  return { total: rows.reduce((sum, r) => sum + r.points, 0), bySource: rows };
}
