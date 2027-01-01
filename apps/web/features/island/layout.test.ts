import { Mesh, Vector3, type Object3D } from 'three';
import { describe, expect, it } from 'vitest';
import { BIOMES, MAX_LEVEL, additions, daysLeft, layoutOf, nextLevel, timeOfDay, weekNumber, type Biome, type Island, type Landmark, type Layout } from './layout';
import { Materials } from './pixel-art';
import { TILE, TILE_TURN, buildIsland, type Move } from './shapes';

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

    const { old } = buildIsland(layout, new Materials(), true);
    let draws = 0;
    old.traverse((node) => {
      if (node instanceof Mesh) draws += node.castShadow ? 2 : 1;
    });
    expect(draws).toBeGreaterThan(3);
    expect(draws).toBeLessThanOrEqual(150);
  });

  /** How far the drawn shapes reach from the middle, along the sides of the sea tile. The beam of light may leave it. */
  const reachOf = (root: Object3D, materials: Materials) => {
    let reach = 0;
    const point = new Vector3();
    const up = new Vector3(0, 1, 0);
    root.updateMatrixWorld(true);
    root.traverse((node) => {
      if (!(node instanceof Mesh) || node.material === materials.beam) return;
      const position = (node as Mesh).geometry.getAttribute('position');
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld).applyAxisAngle(up, -TILE_TURN);
        reach = Math.max(reach, Math.abs(point.x), Math.abs(point.z));
      }
    });
    return reach;
  };

  it.each(cases)('keeps %s at level %i on the sea tile in every week, also while it moves', (biome, level) => {
    const materials = new Materials();
    for (let week = 0; week < 12; week++) {
      // Weeks far apart, so that also the coast differs.
      const weekStart = new Date(Date.UTC(2026, 11, 28 + week * 35)).toISOString().slice(0, 10);
      const { old } = buildIsland(layoutOf({ ...island(biome, week), weekStart }, level), materials, true);
      const movers: [Object3D, Move][] = [];
      old.traverse((node) => {
        const move = node.userData['move'] as Move | undefined;
        if (move) movers.push([node, move]);
      });
      // A quarter of the slowest breath each time.
      for (const now of [0, 2042, 4084, 6126]) {
        for (const [node, move] of movers) move(node, now, 0.5);
        expect(reachOf(old, materials), weekStart).toBeLessThanOrEqual(TILE / 2 + 1e-6);
      }
    }
  }, 60_000);

  /** The shortest way over the ground from a point to anything that is drawn of `object`. */
  const wayTo = (layout: Layout, object: Layout['objects'][number]) => {
    const { fresh } = buildIsland({ ...layout, objects: [object] }, new Materials(), false, new Set());
    const points: [number, number][] = [];
    fresh.updateMatrixWorld(true);
    fresh.traverse((node) => {
      if (!(node instanceof Mesh)) return;
      const position = (node as Mesh).geometry.getAttribute('position');
      const corner = (i: number) => new Vector3().fromBufferAttribute(position, i).applyMatrix4(node.matrixWorld);
      for (let i = 0; i < position.count; i++) {
        const [a, b] = [corner(i), corner(i % 3 === 2 ? i - 2 : i + 1)];
        for (const t of [0, 0.25, 0.5, 0.75]) points.push([a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t]);
      }
    });
    return ({ x, z }: { x: number; z: number }) => Math.min(...points.map(([px, pz]) => Math.hypot(px - x, pz - z)));
  };

  it.each(cases)('keeps the landmarks clear of the house and the peak: %s at level %i', (biome, level) => {
    for (const n of [5, 12, 30]) {
      const layout = layoutOf(island(biome, n), level);
      for (const o of layout.objects.filter((o) => o.id === 'house' || o.id === 'peak')) {
        const way = wayTo(layout, o);
        for (const mark of landmarksOf(layout)) expect(way(mark), `${o.id}, ${n} topics`).toBeGreaterThan(mark.size);
      }
    }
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

describe('nextLevel', () => {
  const at = (biome: Biome, level: number): Island => ({
    ...island(biome),
    level,
    xp: (level - 1) * 40 + 18,
    xpPerLevel: 40,
    today: { date: '2026-12-30', xp: 0, focusMin: 0, selfReportedXp: 0, selfReportedMax: 20 },
    dailyGoal: 40,
  });
  const ADDS = { 1: 'camp', 2: 'bigger', 3: 'cabin', 4: 'dock', 5: 'mill', 6: 'lighthouse' };

  it.each(Object.keys(BIOMES) as Biome[])('says what each level adds to %s', (biome) => {
    for (const [level, adds] of Object.entries(ADDS)) expect(nextLevel(at(biome, Number(level)))).toEqual({ level: Number(level) + 1, xpLeft: 22, adds: [adds] });
    expect(nextLevel(at(biome, MAX_LEVEL))).toBeUndefined();
  });

  it('keeps its promises in every week, whatever the student studies', () => {
    for (const biome of Object.keys(BIOMES) as Biome[])
      for (let week = 0; week < 26; week++)
        for (let n = 1; n <= 8; n++) {
          const weekStart = new Date(Date.UTC(2026, 11, 28 + week * 14)).toISOString().slice(0, 10);
          const studied = { ...island(biome, n), weekStart };
          expect(additions(studied, 2, 3)).toEqual(['bigger']);
          const [before = 0, after = 0] = [2, 3].map((level) => layoutOf(studied, level).objects.find((o) => o.id === 'house')?.size);
          expect(after).toBeGreaterThan(before);
        }
  });

  it('has everything that more than one level added', () => {
    expect(additions(island('tropical'), 1, 5)).toEqual(['camp', 'cabin', 'dock']);
  });
});
