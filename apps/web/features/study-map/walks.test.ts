import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROUND, placeAt, walkOf, type CampusMap } from './walks';

const campus = JSON.parse(readFileSync(new URL('../../public/content/campus/liu.json', import.meta.url), 'utf8')) as CampusMap;
const near = (a: readonly number[], b: readonly number[]) => a.forEach((v, i) => expect(v).toBeCloseTo(b[i] as number, 9));

describe('walks', () => {
  const square: CampusMap['routes'][number] = { p: [[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]], t: [0, 0.25, 0.5, 0.75, 1] };

  it('starts in the middle of a side and comes back to it', () => {
    const walk = walkOf(square, 0.125);
    near(placeAt(walk, 0), [0.5, 0]);
    near(placeAt(walk, ROUND / 2), [0.5, 1]);
    near(placeAt(walk, ROUND), [0.5, 0]);
  });

  it.each([0, 0.25, 0.618, 0.999])('never jumps and never goes back in time, from %f', (start) => {
    for (const route of campus.routes) {
      const walk = walkOf(route, start);
      expect(walk.path).toHaveLength(walk.times.length);
      expect(walk.times.every((t, i) => i === 0 || t >= (walk.times[i - 1] as number))).toBe(true);
      expect(walk.times.at(-1)).toBeCloseTo(2 * ROUND, 6);
      near(placeAt(walk, 7), placeAt(walk, ROUND + 7));
    }
  });
});

describe('the campus file', () => {
  it('has the buildings, signs and walks of Campus Valla', () => {
    expect(campus.buildings.length).toBeGreaterThan(800);
    expect(campus.names.map((d) => d.n)).toEqual(expect.arrayContaining(['A-huset', 'B-huset', 'Key-huset', 'Studenthuset']));
    expect(campus.routes.length).toBeGreaterThan(1);
  });
});
