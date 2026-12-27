import { BIOMES, FIRST_AZIMUTH, type IslandObject, type Layout } from '../layout';

export const WIDTH = 168;
export const HEIGHT = 128;
/** Pixels for one unit of the layout. */
const SCALE = 15;
const CENTER_Y = 68;
const ELEVATION = Math.PI / 6;
const [sinA, cosA, sinE, cosE] = [Math.sin(FIRST_AZIMUTH), Math.cos(FIRST_AZIMUTH), Math.sin(ELEVATION), Math.cos(ELEVATION)];
/** The sea tile and the walls stand with a corner towards the student. */
const CORNER = FIRST_AZIMUTH;
const LIGHT = [0.45, 0.8, 0.4] as const;
const WHITE = 0xf7fafa;

type Point = readonly [x: number, y: number, z: number];

/** A column, box (4 sides) or cone (`top` 0) that stands on the ground; every shape here is made of these. */
interface Solid {
  x: number;
  z: number;
  y?: number;
  height: number;
  bottom: number;
  top: number;
  sides?: number;
  color: number;
  /** An uneven coastline. */
  coast?: number;
}

const box = (x: number, z: number, y: number, width: number, height: number, color: number): Solid => ({ x, z, y, height, bottom: width * Math.SQRT1_2, top: width * Math.SQRT1_2, sides: 4, color });
const cone = (x: number, z: number, y: number, bottom: number, height: number, color: number, top = 0, sides = 7): Solid => ({ x, z, y, height, bottom, top, sides, color });

/** The same objects as in the scene, in simpler shapes. */
function solidsOf(o: IslandObject, { biome }: Layout): Solid[] {
  const { x, z } = o;
  const theme = BIOMES[biome];
  /** `right` as the student sees it. */
  const beside = (right: number) => [x + right * cosA, z - right * sinA] as const;
  switch (o.kind) {
    case 'landmark': {
      const s = o.scale * 0.75;
      const color = o.gold ? 0xf6b63c : 0xf7f2e6;
      const bars = [[0.35, 0.8, 1.1, 0.8, 0.35], [], [0.4, 0.7, 0.95, 1.05, 1], [1.05, 0.7, 0.35], []][o.shape] ?? [];
      const figure =
        bars.length > 0
          ? bars.map((h, i) => box(...beside((i - (bars.length - 1) / 2) * 0.28 * s), 0.18 * s, 0.29 * s, h * o.height * s, color))
          : o.shape === 1
            ? [box(x, z, 0.18 * s, 0.6 * s, 0.5 * o.height * s, color), box(x, z, (0.18 + 0.5 * o.height) * s, 0.4 * s, 0.4 * o.height * s, color), box(x, z, (0.18 + 0.9 * o.height) * s, 0.22 * s, 0.25 * o.height * s, color)]
            : [cone(x, z, 0.18 * s, 0.45 * s, 1.3 * o.height * s, color)];
      return [cone(x, z, 0, 0.76 * s, 0.18 * s, o.gold ? 0xd98f2a : 0x7f90b8, 0.7 * s, 12), ...figure];
    }
    case 'house': {
      const s = o.scale;
      const roof = (px: number, pz: number, y: number, width: number, height: number) => cone(px, pz, y * s, width * s * Math.SQRT1_2, height * s, theme.roof, 0, 4);
      const parts = [box(x, z, 0, s, 0.7 * s, 0xb07a4e), roof(x, z, 0.7, 1.35, 0.75)];
      if (o.level >= 2) parts.push(box(x - 0.2 * s, z - 0.2 * s, 0.9 * s, 0.2 * s, 0.6 * s, 0x9a8f88));
      if (o.level >= 4) parts.push(box(x + 0.75 * s, z, 0, 0.6 * s, 0.5 * s, 0xc08a5a), roof(x + 0.75 * s, z, 0.5, 0.85, 0.45));
      if (o.level >= 6) parts.push(cone(x - 0.6 * s, z, 0, 0.3 * s, 1.5 * s, 0xb9b2a6, 0.27 * s, 8), cone(x - 0.6 * s, z, 1.5 * s, 0.4 * s, 0.6 * s, theme.roof, 0, 8));
      return parts;
    }
    case 'camp':
      return [cone(x - 0.25, z, 0, 0.42, 0.55, 0xf2e6cf, 0, 4), cone(x + 0.3, z, 0, 0.1, 0.24, 0xffa23e)];
    case 'dock':
      return [...[0, 0.35, 0.7].map((d) => box(x + sinA * d, z + cosA * d, -0.2, 0.42, 0.1, 0xa87c52)), box(...beside(0.8), -0.5, 0.45, 0.2, 0xc84b31), cone(...beside(0.8), -0.3, 0.3, 0.9, WHITE, 0, 4)];
    case 'mill':
      return [cone(x, z, 0, 0.42, 1.3, 0xeee3cf, 0.24, 8), cone(x, z, 1.3, 0.34, 0.36, 0xb5533c), ...[-0.32, 0, 0.32].map((d) => box(x + d * cosA + sinA * 0.4, z - d * sinA + cosA * 0.4, d === 0 ? 0.9 : 1.2, d === 0 ? 0.14 : 0.34, d === 0 ? 0.8 : 0.14, WHITE))];
    case 'lighthouse':
      return [cone(x, z, -0.3, 0.6, 0.35, 0x8b8f8c, 0.5), cone(x, z, 0, 0.36, 0.7, WHITE, 0.3, 10), cone(x, z, 0.7, 0.3, 0.6, 0xd6452b, 0.25, 10), cone(x, z, 1.3, 0.25, 0.6, WHITE, 0.2, 10), cone(x, z, 1.9, 0.18, 0.25, 0xffd766, 0.18, 8), cone(x, z, 2.15, 0.26, 0.25, 0xd6452b)];
    case 'bush':
      return [cone(x, z, 0, 0.16 * o.scale, 0.24 * o.scale, theme.trees[0] ?? 0, 0.08 * o.scale)];
    case 'stone':
      return [cone(x, z, 0, 0.14 * o.scale, 0.14 * o.scale, 0x9a958e, 0.07 * o.scale, 5)];
    case 'lagoon':
      return [cone(x, z, 0, 0.8, 0.12, 0xb9a88c, 0.75, 14), cone(x, z, 0.12, 0.62, 0.02, 0x35d6d0, 0.62, 14)];
    case 'volcano': {
      const h = o.height * 0.8;
      return [cone(x, z, 0, 0.98, h, 0x5a2f27, 0.32, 9), cone(x, z, h, 0.24, 0.05, 0xff8a1f, 0.24, 9), box(x + sinA * 0.55, z + cosA * 0.55, h * 0.35, 0.16, h * 0.32, 0xff6a1f)];
    }
    case 'crystal':
      return ([[0, 0, 1], [0.4, 0.1, 0.7], [-0.35, 0.15, 0.75], [0.1, 0.45, 0.5], [-0.2, -0.4, 0.6]] as const).flatMap(([dx, dz, q]) => [
        cone(x + dx, z + dz, 0, 0.17 * q + 0.04, o.height * q, 0xb03af2, 0.17 * q + 0.04, 6),
        cone(x + dx, z + dz, o.height * q, 0.17 * q + 0.04, 0.2, 0xf3c6ff, 0, 6),
      ]);
    case 'giant': {
      const h = o.height;
      return [cone(x, z, 0, 0.2, h * 0.6, 0x7a4a2c, 0.14), cone(x, z, h * 0.4, 0.45, h * 0.3, 0xe8702a, 0.72), cone(x, z, h * 0.7, 0.72, h * 0.45, 0xf0a534, 0.2)];
    }
    case 'ice':
    case 'peaks':
      return ([[-0.15, -0.2, 1], [0.45, -0.2, 0.7], [-0.55, 0.15, 0.6]] as const).flatMap(([dx, dz, q]) => {
        const [r, h] = [0.5 * q + 0.12, o.height * 1.05 * q];
        return [cone(x + dx, z + dz, 0, r, h * 0.6, o.kind === 'ice' ? 0x8d99a6 : 0x858b89, r * 0.4, 6), cone(x + dx, z + dz, h * 0.6, r * 0.4, h * 0.4, WHITE, 0, 6)];
      });
    case 'shard':
      return [cone(x, z, 0, 0.13 * o.scale, 0.75 * o.scale, o.color, 0.1 * o.scale, 6), cone(x, z, 0.75 * o.scale, 0.1 * o.scale, 0.16 * o.scale, 0xf0ccff)];
    case 'palm':
      return [cone(x, z, 0, 0.07, 0.8 * o.scale, 0x9a6b3f, 0.05), cone(x, z, 0.62 * o.scale, 0.42 * o.scale, 0.28 * o.scale, o.color, 0, 6)];
    case 'round':
      return [cone(x, z, 0, 0.07, 0.35 * o.scale, 0x7a5638), cone(x, z, 0.28 * o.scale, 0.24 * o.scale, 0.28 * o.scale, o.color, 0.36 * o.scale), cone(x, z, 0.56 * o.scale, 0.36 * o.scale, 0.34 * o.scale, o.color, 0.1)];
    case 'pine':
    case 'snowyPine':
      return [0, 1, 2].flatMap((i) => {
        const [q, y] = [o.scale, (0.24 + 0.26 * i) * o.scale];
        const leaves = cone(x, z, y, (0.36 - 0.08 * i) * q, 0.4 * q, o.color);
        return o.kind === 'snowyPine' ? [leaves, cone(x, z, y + 0.17 * q, (0.25 - 0.06 * i) * q, 0.24 * q, WHITE)] : [leaves];
      });
  }
}

const wave = (seed: number | undefined, angle: number) => (seed === undefined ? 1 : 1 + 0.05 * Math.sin(3 * angle + seed) + 0.03 * Math.sin(5 * angle + seed * 2) + 0.02 * Math.sin(11 * angle + seed));
const shade = (color: number, f: number) => [16, 8, 0].map((shift) => Math.min(255, ((color >> shift) & 255) * f));

/** The walls and the top of a solid as triangles. */
function trianglesOf({ x, z, y = 0, height, bottom, top, sides = 7, coast }: Solid): [Point, Point, Point][] {
  const ring = (radius: number, at: number) =>
    Array.from({ length: sides }, (_, i): Point => {
      const angle = CORNER + (i / sides) * 2 * Math.PI;
      const r = radius * wave(coast, angle);
      return [x + Math.sin(angle) * r, at, z + Math.cos(angle) * r];
    });
  const [low, high] = [ring(bottom, y), ring(top, y + height)];
  return low.flatMap((a, i): [Point, Point, Point][] => {
    const next = (i + 1) % sides;
    const [b, c, d] = [low[next], high[next], high[i]];
    if (!b || !c || !d) return [];
    return [[a, b, c], [a, c, d], [[x, y + height, z], d, c]];
  });
}

/**
 * A still picture of the island in the look of the scene, as RGBA pixels. Drawn without three.js, which is only for the
 * island page: every solid is cut into triangles, and the nearest one wins in each pixel.
 */
export function drawIsland(layout: Layout): Uint8ClampedArray<ArrayBuffer> {
  const { biome, radius, seed, objects } = layout;
  const theme = BIOMES[biome];
  const pixels = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  const depth = new Float32Array(WIDTH * HEIGHT).fill(-Infinity);
  const owner = new Uint16Array(WIDTH * HEIGHT);

  const fill = (triangle: [Point, Point, Point], color: number, id: number) => {
    const [a, b, c] = triangle.map(([x, y, z]) => {
      const ahead = x * sinA + z * cosA;
      return [WIDTH / 2 + (x * cosA - z * sinA) * SCALE, CENTER_Y - (y * cosE - ahead * sinE) * SCALE, y * sinE + ahead * cosE] as const;
    }) as [Point, Point, Point];
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    if (area === 0) return;
    const [p, q, r] = triangle;
    const [ux, uy, uz, vx, vy, vz] = [q[0] - p[0], q[1] - p[1], q[2] - p[2], r[0] - p[0], r[1] - p[1], r[2] - p[2]];
    const normal = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx] as const;
    const lit = (normal[0] * LIGHT[0] + normal[1] * LIGHT[1] + normal[2] * LIGHT[2]) / Math.hypot(...normal);
    // Flat steps of light, as in the scene.
    const rgb = shade(color, 0.64 + 0.13 * Math.round(Math.max(0, lit) * 3.4));
    for (let y = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))); y < Math.min(HEIGHT, Math.max(a[1], b[1], c[1])); y++) {
      for (let x = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))); x < Math.min(WIDTH, Math.max(a[0], b[0], c[0])); x++) {
        const [px, py] = [x + 0.5, y + 0.5];
        const wb = ((px - a[0]) * (c[1] - a[1]) - (py - a[1]) * (c[0] - a[0])) / area;
        const wc = ((b[0] - a[0]) * (py - a[1]) - (b[1] - a[1]) * (px - a[0])) / area;
        if (wb < 0 || wc < 0 || wb + wc > 1) continue;
        const near = a[2] + wb * (b[2] - a[2]) + wc * (c[2] - a[2]);
        const i = y * WIDTH + x;
        if (near <= (depth[i] ?? 0)) continue;
        depth[i] = near;
        owner[i] = id;
        pixels.set([...rgb, 255], i * 4);
      }
    }
  };
  const draw = (solids: readonly Solid[], id: number) => solids.forEach((solid) => trianglesOf(solid).forEach((t) => fill(t, solid.color, id)));

  const land = (size: number, y: number, height: number, color: number): Solid => ({ x: 0, z: 0, y, height, bottom: radius * (size + 0.03), top: radius * size, sides: 60, color, coast: seed });
  draw(
    [
      box(0, 0, -1.4, 7.8, 0.9, theme.sea),
      { ...land(1.17, -0.5, 0.01, 0xffffff), bottom: radius * 1.17 },
      land(1.1, -0.5, 0.25, theme.shore),
      land(1, -0.3, 0.3, theme.ground),
    ],
    1,
  );
  objects.forEach((o, i) => draw(solidsOf(o, layout), i + 2));

  // A dark line where an object ends in front of something else.
  const line = pixels.slice();
  for (let i = 0; i < owner.length; i++) {
    const id = owner[i] ?? 0;
    if (id < 2 || ![i - 1, i + 1, i - WIDTH, i + WIDTH].some((n) => owner[n] !== id && (depth[i] ?? 0) > (depth[n] ?? 0))) continue;
    for (let c = 0; c < 3; c++) line[i * 4 + c] = (pixels[i * 4 + c] ?? 0) * 0.35;
  }
  return line;
}
