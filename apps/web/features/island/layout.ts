import type { GamificationComponents } from '@qmath/contracts/api';

type Schemas = GamificationComponents['schemas'];
export type Island = Schemas['Island'];
export type Biome = Schemas['Biome'];

export const MAX_LEVEL = 7;
const DAY_MS = 86_400_000;

type Tree = 'palm' | 'pine' | 'snowyPine' | 'shard' | 'round';
type Peak = 'lagoon' | 'ice' | 'volcano' | 'crystal' | 'peaks' | 'giant';

export const BIOMES: Readonly<Record<Biome, { ground: number; shore: number; sea: number; trees: readonly number[]; tree: Tree; peak: Peak }>> = {
  tropical: { ground: 0x93b83c, shore: 0xe8cf98, sea: 0x2cc9b0, trees: [0x4f9a35, 0x6cb53e], tree: 'palm', peak: 'lagoon' },
  winter: { ground: 0xf2f6f8, shore: 0x9a7468, sea: 0x9ccfd2, trees: [0x3f7d72, 0x5b9a8c], tree: 'snowyPine', peak: 'ice' },
  volcano: { ground: 0x8aa437, shore: 0xc79f66, sea: 0x1fbfa6, trees: [0x4f9a35, 0x5fa838], tree: 'palm', peak: 'volcano' },
  crystal: { ground: 0xb9b3cf, shore: 0x6a5a63, sea: 0x35cdb4, trees: [0xb44df0, 0xd68bff, 0x8a35d6], tree: 'shard', peak: 'crystal' },
  mountain: { ground: 0x6fa04a, shore: 0xdcc596, sea: 0x2fc4a8, trees: [0x2f6b3f, 0x4a8a45], tree: 'pine', peak: 'peaks' },
  autumn: { ground: 0x9aa03f, shore: 0xb99b68, sea: 0x4fceb4, trees: [0xe8702a, 0xf0a534, 0xc9462a], tree: 'round', peak: 'giant' },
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
export type Building = Placed & { kind: 'camp' | 'cabin' | 'dock' | 'mill' | 'lighthouse' };
export type PeakObject = Placed & { kind: Peak; height: number };
export type TreeObject = Placed & { kind: Tree; scale: number; color: number; /** Between 0 and 1. */ lean: number };
export type Landmark = Placed & { kind: 'landmark'; topicId: string; shape: number; height: number; scale: number; gold: boolean };
export type IslandObject = Building | PeakObject | TreeObject | Landmark;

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

const SLOTS = [90, 40, 140, -4, 184];
const LANDMARK_SIZE = 0.75;
const hash = (text: string) => [...text].reduce((sum, c) => (Math.imul(sum, 31) + c.charCodeAt(0)) >>> 0, 0);
const polar = (radius: number, degrees: number, distance: number) => {
  const angle = (degrees * Math.PI) / 180;
  return { x: Math.cos(angle) * radius * distance, z: Math.sin(angle) * radius * distance, angle };
};
const isFree = (objects: readonly Placed[], x: number, z: number, gap: number) => objects.every((o) => Math.hypot(o.x - x, o.z - z) > o.size + gap);

/**
 * One landmark for each topic. The first five stand on the places of the prototype, chosen by topic, so that a new topic moves the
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
      let at = slot === undefined ? undefined : polar(radius, SLOTS[slot] ?? 0, 0.64);
      for (let tries = 0; !at && tries < 200; tries++) {
        const spot = polar(radius, next() * 360, Math.sqrt(next()) * 0.86);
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
  const radius = 2.7 + 0.3 * level;
  const theme = BIOMES[biome];
  const objects: IslandObject[] = [];
  const build = (kind: Building['kind'], degrees: number, distance: number, size: number, id: string = kind) => objects.push({ kind, id, size, ...polar(radius, degrees, distance) });
  build('camp', 90, 0.12, 0.7);
  if (level >= 3) build('cabin', -80, 0.2, 0.75);
  objects.push({ kind: theme.peak, id: 'peak', size: 1.45, height: 0.85 + level * 0.16, ...polar(radius, 228, 0.52) });
  if (level >= 4) build('cabin', -85, 0.72, 0.7, 'cabin2');
  if (level >= 5) build('dock', 65, 1.12, 0.6);
  if (level >= 6) build('mill', -50, 0.72, 0.65);
  if (level >= 7) build('lighthouse', -26, 0.98, 0.7);
  objects.push(...landmarks(topics, radius, objects, seed));

  const next = random(seed * 97 + 11);
  const wanted = level < 2 ? 3 : level * 6;
  for (let tries = 0, trees = 0; tries < 400 && trees < wanted; tries++) {
    const spot = polar(radius, next() * 360, Math.sqrt(next()) * 0.9);
    const scale = 0.75 + next() * 0.6;
    const lean = next();
    if (!isFree(objects, spot.x, spot.z, 0.26)) continue;
    trees++;
    objects.push({ kind: theme.tree, id: `tree${tries}`, size: 0.2, scale, lean, color: theme.trees[Math.floor(lean * theme.trees.length)] ?? 0, ...spot });
  }
  return { biome, level, radius, seed, objects };
}

export type TimeOfDay = 'morning' | 'day' | 'evening' | 'night';
export const timeOfDay = (hour: number): TimeOfDay => (hour >= 5 && hour < 10 ? 'morning' : hour >= 10 && hour < 17 ? 'day' : hour >= 17 && hour < 21 ? 'evening' : 'night');

/** ISO 8601: the week of its Thursday. */
export function weekNumber(weekStart: string): number {
  const thursday = new Date(Date.parse(weekStart) + 3 * DAY_MS);
  return 1 + Math.floor((thursday.getTime() - Date.UTC(thursday.getUTCFullYear(), 0, 1)) / (7 * DAY_MS));
}

export const lastDay = (weekStart: string) => new Date(Date.parse(weekStart) + 6 * DAY_MS);
