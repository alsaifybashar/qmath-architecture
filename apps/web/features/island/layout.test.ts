import { Mesh } from 'three';
import { describe, expect, it } from 'vitest';
import { BIOMES, MAX_LEVEL, daysLeft, layoutOf, timeOfDay, weekNumber, type Biome, type Island, type Landmark, type Layout } from './layout';
import { Materials } from './pixel-art';
import { buildIsland } from './shapes';

const topicsOf = (n: number): Island['topics'] => Array.from({ length: n }, (_, i) => ({ topicId: `01JTOPIC${String(i * 7).padStart(4, '0')}`, xp: 10 * (n - i), strong: i === 1 }));
const island = (biome: Biome, n = 5) => ({ biome, weekStart: '2026-12-28', topics: topicsOf(n) });
const landmarksOf = (layout: Layout) => layout.objects.filter((o): o is Landmark => o.kind === 'landmark');
const LEVELS = Array.from({ length: MAX_LEVEL }, (_, i) => i + 1);
const cases = (Object.keys(BIOMES) as Biome[]).flatMap((biome) => LEVELS.map((level) => [biome, level] as const));

describe('layoutOf', () => {
  it.each(cases)('lays out %s at level %i, the same each time and within the draw call budget', (biome, level) => {
    const layout = layoutOf(island(biome), level);
    expect(layoutOf(island(biome), level)).toEqual(layout);
    const { objects, radius } = layout;
    expect(new Set(objects.map((o) => o.id)).size).toBe(objects.length);
    expect(landmarksOf(layout)).toHaveLength(5);
    expect(objects.filter((o) => o.kind === BIOMES[biome].peak)).toHaveLength(1);
    const trees = objects.filter((o) => o.kind === BIOMES[biome].tree);
    expect(trees.length).toBeGreaterThanOrEqual(3);
    for (const t of trees) {
      expect(Math.hypot(t.x, t.z)).toBeLessThanOrEqual(radius * 0.9);
      for (const o of objects) if (o !== t) expect(Math.hypot(o.x - t.x, o.z - t.z)).toBeGreaterThan(Math.min(o.size, t.size) + 0.2);
    }

    // Nothing reaches over the edge of the sea tile, however it is turned.
    for (const o of objects) expect(Math.hypot(o.x, o.z)).toBeLessThan(4.5);

    const { old } = buildIsland(layout, new Materials(), true);
    let draws = 0;
    old.traverse((node) => {
      if (node instanceof Mesh) draws += node.castShadow ? 2 : 1;
    });
    expect(draws).toBeGreaterThan(3);
    expect(draws).toBeLessThanOrEqual(150);
  });

  it('adds buildings with the level', () => {
    const kinds = (level: number) => layoutOf(island('tropical'), level).objects.map((o) => o.kind);
    expect(kinds(1)).not.toContain('camp');
    expect(kinds(4).filter((k) => k === 'house')).toHaveLength(2);
    expect(kinds(7)).toEqual(expect.arrayContaining(['camp', 'house', 'dock', 'mill', 'lighthouse']));
  });

  it('makes a landmark higher with its XP, and gold when the topic is strong', () => {
    const marks = new Map(landmarksOf(layoutOf(island('winter'), 4)).map((o) => [o.topicId, o]));
    const [first, second, third] = topicsOf(5).map((t) => marks.get(t.topicId));
    expect(first?.height).toBeGreaterThan(third?.height ?? Infinity);
    expect([first?.gold, second?.gold, third?.gold]).toEqual([false, true, false]);
  });

  it('is an island without landmarks in an empty week', () => {
    const layout = layoutOf(island('autumn', 0), 1);
    expect(landmarksOf(layout)).toEqual([]);
    expect(layout.objects.map((o) => o.kind)).toEqual(expect.arrayContaining(['house', 'giant', 'round']));
  });

  it.each([1, 7])('finds room for many topics at level %i', (level) => {
    const marks = landmarksOf(layoutOf(island('volcano', 30), level));
    expect(marks).toHaveLength(30);
    for (const a of marks) for (const b of marks) if (a !== b) expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThanOrEqual(a.size + b.size);
  });

  it('does not depend on the order of the topics', () => {
    const { topics, ...rest } = island('crystal', 4);
    expect(layoutOf({ ...rest, topics: [...topics].reverse() }, 4)).toEqual(layoutOf({ ...rest, topics }, 4));
  });
});

it('numbers weeks as ISO 8601', () => {
  expect(['2026-12-28', '2027-01-04', '2024-12-30', '2026-06-15'].map(weekNumber)).toEqual([53, 1, 1, 25]);
});

it('counts the days that are left', () => {
  expect(['2026-12-28', '2026-12-30', '2027-01-03'].map((day) => daysLeft('2026-12-28', day))).toEqual([6, 4, 0]);
});

it('knows the time of day', () => {
  expect([0, 4, 5, 9, 10, 16, 17, 20, 21, 23].map(timeOfDay)).toEqual(['night', 'night', 'morning', 'morning', 'day', 'day', 'evening', 'evening', 'night', 'night']);
});
