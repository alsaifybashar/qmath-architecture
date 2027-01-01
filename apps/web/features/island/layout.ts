import type { GamificationComponents } from '@qmath/contracts/api';

type Schemas = GamificationComponents['schemas'];
export type Island = Schemas['Island'];
export type Biome = Schemas['Biome'];

export const MAX_LEVEL = 7;
const DAY_MS = 86_400_000;

type Tree = 'palm' | 'pine' | 'snowyPine' | 'shard' | 'round';
type Peak = 'lagoon' | 'ice' | 'volcano' | 'crystal' | 'peaks' | 'giant';

export const BIOMES: Readonly<Record<Biome, { ground: number; shore: number; sea: number; trees: readonly number[]; roof: number; tree: Tree; peak: Peak }>> = {
  tropical: { ground: 0x93b83c, shore: 0xe8cf98, sea: 0x2cc9b0, trees: [0x4f9a35, 0x6cb53e], roof: 0xc65a3a, tree: 'palm', peak: 'lagoon' },
  winter: { ground: 0xf2f6f8, shore: 0x9a7468, sea: 0x9ccfd2, trees: [0x3f7d72, 0x5b9a8c], roof: 0x4f7884, tree: 'snowyPine', peak: 'ice' },
  volcano: { ground: 0x8aa437, shore: 0xc79f66, sea: 0x1fbfa6, trees: [0x4f9a35, 0x5fa838], roof: 0xb5533c, tree: 'palm', peak: 'volcano' },
  crystal: { ground: 0xb9b3cf, shore: 0x6a5a63, sea: 0x35cdb4, trees: [0xb44df0, 0xd68bff, 0x8a35d6], roof: 0x5b4a86, tree: 'shard', peak: 'crystal' },
  mountain: { ground: 0x6fa04a, shore: 0xdcc596, sea: 0x2fc4a8, trees: [0x2f6b3f, 0x4a8a45], roof: 0x47708a, tree: 'pine', peak: 'peaks' },
  autumn: { ground: 0x9aa03f, shore: 0xb99b68, sea: 0x4fceb4, trees: [0xe8702a, 0xf0a534, 0xc9462a], roof: 0x8a4636, tree: 'round', peak: 'giant' },
};

interface Placed {
  id: string;
  x: number;
  z: number;
  /** Direction from the centre, in radians. */
  angle: number;
  /** Radius of the ground it takes up. */
  size: number;
}
export type Building = Placed & { kind: 'camp' | 'dock' | 'mill' | 'lighthouse' };
export type House = Placed & { kind: 'house'; scale: number; level: number };
export type Decor = Placed & { kind: 'bush' | 'stone'; scale: number };
export type PeakObject = Placed & { kind: Peak; height: number };
export type TreeObject = Placed & { kind: Tree; scale: number; color: number; /** Between 0 and 1. */ lean: number };
export type Landmark = Placed & { kind: 'landmark'; topicId: string; shape: number; height: number; scale: number; gold: boolean };
export type IslandObject = Building | House | PeakObject | TreeObject | Decor | Landmark;

export interface Layout {
  biome: Biome;
  level: number;
  radius: number;
  seed: number;
  objects: IslandObject[];
}

const random = (state: number) => () => {
  let a = state;
  a = (Math.imul(a ^ (a >>> 15), 1 | a) + 0x6d2b79f5) | 0;
  state = a;
  return ((a ^ (a >>> 14)) >>> 0) / 4294967296;
};

/** The side of the island that faces the student first, in degrees. */
const FRONT = 70;
/** Direction of the first camera, in radians from the z axis. */
export const FIRST_AZIMUTH = ((90 - FRONT) * Math.PI) / 180;
/** Round the front. */
const SLOTS = [70, 20, 120, -30, 170];
const LANDMARK_SIZE = 0.57;
const hash = (text: string) => [...text].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) >>> 0, 0);
const polar = (radius: number, degrees: number, distance: number) => {
  const angle = (degrees * Math.PI) / 180;
  return { x: Math.cos(angle) * radius * distance, z: Math.sin(angle) * radius * distance, angle };
};
const isFree = (objects: readonly Placed[], x: number, z: number, gap: number) => objects.every((o) => Math.hypot(o.x - x, o.z - z) > o.size + gap);

/** A tree here would stand in front of a landmark or the house in the first view. */
const hides = (objects: readonly IslandObject[], x: number, z: number) =>
  objects.some((o) => {
    if (o.kind !== 'landmark' && o.kind !== 'house') return false;
    const [dx, dz] = [x - o.x, z - o.z];
    const ahead = dx * Math.sin(FIRST_AZIMUTH) + dz * Math.cos(FIRST_AZIMUTH);
    return ahead > 0 && ahead < 2 && Math.abs(dx * Math.cos(FIRST_AZIMUTH) - dz * Math.sin(FIRST_AZIMUTH)) < o.size + 0.25;
  });

/**
 * One landmark for each topic. The first five have a place of their own, chosen by topic, so that a new topic moves the
 * others as little as possible. With more, all get smaller until there is room.
 */
function landmarks(topics: Island['topics'], radius: number, taken: readonly IslandObject[], seed: number): Landmark[] {
  const free = SLOTS.map((_, i) => i);
  const sorted = [...topics].sort((a, b) => (a.topicId < b.topicId ? -1 : 1));
  const onSlot = sorted.slice(0, SLOTS.length).map((t) => {
    const wanted = hash(t.topicId) % SLOTS.length;
    return free.splice(Math.max(0, free.indexOf(wanted)), 1)[0] ?? 0;
  });
  for (let scale = 1; ; scale *= 0.85) {
    const next = random(seed);
    const size = LANDMARK_SIZE * scale;
    const placed: Landmark[] = [];
    for (const [i, t] of sorted.entries()) {
      const slot = onSlot[i];
      let at = slot === undefined ? undefined : polar(radius, SLOTS[slot] ?? 0, 0.66);
      for (let tries = 0; !at && tries < 200; tries++) {
        const spot = polar(radius, next() * 360, Math.sqrt(next()) * 0.82);
        if (isFree([...taken, ...placed], spot.x, spot.z, size)) at = spot;
      }
      if (!at) break;
      placed.push({ kind: 'landmark', id: t.topicId, topicId: t.topicId, ...at, size, scale, shape: slot ?? hash(t.topicId) % SLOTS.length, height: 0.75 + Math.min(t.xp, 90) / 75, gold: t.strong });
    }
    if (placed.length === sorted.length) return placed;
  }
}

/** Everything on the island at `level`, which can be an earlier one of the same week. The same input gives the same island. */
export function layoutOf({ biome, topics, weekStart }: Pick<Island, 'biome' | 'topics' | 'weekStart'>, level: number): Layout {
  const seed = Math.floor(Date.parse(weekStart) / (7 * DAY_MS));
  const radius = 2.62 + 0.09 * level;
  const theme = BIOMES[biome];
  const objects: IslandObject[] = [];
  const build = (kind: Building['kind'], degrees: number, distance: number, size: number) => objects.push({ kind, id: kind, size, ...polar(radius, degrees, distance) });
  const scale = 0.8 + level * 0.05;
  // Up to its eaves, and from level 4 to the end of its wing.
  objects.push({ kind: 'house', id: 'house', size: scale * (level >= 4 ? 1.2 : 0.9), scale, level, ...polar(radius, 215, 0.3) });
  objects.push({ kind: theme.peak, id: 'peak', size: 1.05, height: 0.85 + level * 0.16, ...polar(radius, 280, 0.68) });
  if (level >= 2) build('camp', 70, 0.16, 0.4);
  if (level >= 4) objects.push({ kind: 'house', id: 'cabin', size: 0.5, scale: 0.6, level: 1, ...polar(radius, 245, 0.8) });
  // Towards the near corner of the sea, where there is room for the boat.
  if (level >= 5) build('dock', FRONT, 1.1, 0.5);
  if (level >= 6) build('mill', 200, 0.85, 0.5);
  if (level >= 7) build('lighthouse', -10, 0.95, 0.5);
  objects.push(...landmarks(topics, radius, objects, seed));

  const next = random(seed * 97 + 11);
  const scatter = (name: string, wanted: number, size: number, make: (at: Placed, scale: number, lean: number) => IslandObject) => {
    for (let tries = 0, found = 0; tries < 400 && found < wanted; tries++) {
      const spot = polar(radius, next() * 360, Math.sqrt(next()) * 0.86);
      const scale = 0.75 + next() * 0.6;
      const lean = next();
      if (!isFree(objects, spot.x, spot.z, size) || (name === 'tree' && hides(objects, spot.x, spot.z))) continue;
      found++;
      objects.push(make({ id: `${name}${tries}`, size, ...spot }, scale, lean));
    }
  };
  scatter('tree', 3 + Math.floor(level * 1.5), 0.24, (at, scale, lean) => ({ ...at, kind: theme.tree, scale, lean, color: theme.trees[Math.floor(lean * theme.trees.length)] ?? 0 }));
  scatter('decor', 5 + level * 2, 0.12, (at, scale, lean) => ({ ...at, kind: lean < 0.5 ? 'bush' : 'stone', scale }));
  return { biome, level, radius, seed, objects };
}

const BUILDINGS = ['camp', 'cabin', 'dock', 'mill', 'lighthouse'] as const;
/** `bigger` is a bigger house, when nothing is built. Not more trees: with many landmarks there is no room for them. */
export type Addition = (typeof BUILDINGS)[number] | 'bigger';

/** What the island has at level `to` and did not have at `from`, as the scene draws it. */
export function additions(island: Pick<Island, 'biome' | 'topics' | 'weekStart'>, from: number, to: number): Addition[] {
  const [before, after] = [from, to].map((level) => new Set(layoutOf(island, level).objects.map((o) => o.id)));
  const built = BUILDINGS.filter((id) => after?.has(id) && !before?.has(id));
  return built.length > 0 ? built : ['bigger'];
}

/** The next level, the XP that are left to it and what it adds. Undefined at the highest level. */
export function nextLevel(island: Island): { level: number; xpLeft: number; adds: Addition[] } | undefined {
  const { level, xp, xpPerLevel } = island;
  return level >= MAX_LEVEL ? undefined : { level: level + 1, xpLeft: level * xpPerLevel - xp, adds: additions(island, level, level + 1) };
}

export type TimeOfDay = 'morning' | 'day' | 'evening' | 'night';
export const timeOfDay = (hour: number): TimeOfDay => (hour >= 5 && hour < 10 ? 'morning' : hour >= 10 && hour < 17 ? 'day' : hour >= 17 && hour < 21 ? 'evening' : 'night');

/** ISO 8601: the week of its Thursday. */
export function weekNumber(weekStart: string): number {
  const thursday = new Date(Date.parse(weekStart) + 3 * DAY_MS);
  return 1 + Math.floor((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / (7 * DAY_MS));
}

/** Whole days after `today` until the island is finished: 6 on a Monday, 0 on a Sunday. */
export const daysLeft = (weekStart: string, today: string) => 6 - Math.round((Date.parse(today) - Date.parse(weekStart)) / DAY_MS);

export const lastDay = (weekStart: string) => new Date(Date.parse(weekStart) + 6 * DAY_MS);
