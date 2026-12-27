import {
  BoxGeometry,
  CatmullRomCurve3,
  CircleGeometry,
  Color,
  ConeGeometry,
  CylinderGeometry,
  DodecahedronGeometry,
  Float32BufferAttribute,
  Group,
  IcosahedronGeometry,
  Mesh,
  SphereGeometry,
  TorusGeometry,
  TubeGeometry,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { BIOMES, FIRST_AZIMUTH, type Building, type Decor, type House, type IslandObject, type Layout, type PeakObject, type TreeObject } from './layout';
import { LAST_ID, PATTERN, TERRAIN, type Materials, type Pattern } from './pixel-art';

/** Moves an object for one frame; `now` in milliseconds, `dt` in seconds. */
export type Move = (node: Object3D, now: number, dt: number) => void;

const box = (x: number, y: number, z: number) => new BoxGeometry(x, y, z);
const cylinder = (top: number, bottom: number, height: number, sides = 8) => new CylinderGeometry(top, bottom, height, sides);
const cone = (radius: number, height: number, sides = 7) => new ConeGeometry(radius, height, sides);
const ball = (radius: number, detail: number) => new IcosahedronGeometry(radius, detail);
const group = (...parts: Object3D[]) => (parts.length === 0 ? new Group() : new Group().add(...parts));
const moving = <T extends Object3D>(node: T, move: Move): T => {
  node.userData['move'] = move;
  return node;
};

/** The side of the sea tile. It is the same at every level, so that the island is seen to grow. */
export const TILE = 9;
/** Turns a corner of the tile to the first camera. */
export const TILE_TURN = FIRST_AZIMUTH + Math.PI / 4;
const PEDESTAL = 0.75;
/** How much wider the rings of water get. */
const BREATH = 0.012;
/** A part with an outline of its own. */
const own = <T extends Object3D>(node: T): T => {
  node.userData['own'] = true;
  return node;
};

/** Makes a ring of water smaller where it would reach over the edge of the tile, also at its widest. */
function fitTile<T extends BufferGeometry>(geometry: T): T {
  const p = geometry.getAttribute('position');
  let reach = 0;
  for (let i = 0; i < p.count; i++) {
    const [x, z] = [p.getX(i), p.getZ(i)];
    reach = Math.max(reach, Math.abs(x * Math.cos(TILE_TURN) - z * Math.sin(TILE_TURN)), Math.abs(x * Math.sin(TILE_TURN) + z * Math.cos(TILE_TURN)));
  }
  const f = Math.min(1, (TILE / 2 - 0.1) / (reach * (1 + BREATH)));
  return geometry.scale(f, 1, f);
}

/** An uneven coastline. */
function coast<T extends BufferGeometry>(geometry: T, seed: number): T {
  const p = geometry.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const angle = Math.atan2(p.getZ(i), p.getX(i));
    const f = 1 + 0.05 * Math.sin(3 * angle + seed) + 0.03 * Math.sin(5 * angle + seed * 2) + 0.02 * Math.sin(11 * angle + seed) + 0.012 * Math.sin(23 * angle);
    p.setXYZ(i, p.getX(i) * f, p.getY(i), p.getZ(i) * f);
  }
  return geometry;
}

function shapes(materials: Materials, night: boolean) {
  const mesh = (geometry: BufferGeometry, color: number, x = 0, y = 0, z = 0, emissive = 0, pattern: Pattern = 'plain') => {
    const m = new Mesh(geometry, materials.glow(emissive));
    m.position.set(x, y, z);
    Object.assign(m.userData, { color, pattern });
    return m;
  };
  const tube = (points: Vector3[], radius: number, color: number, emissive: number) => mesh(new TubeGeometry(new CatmullRomCurve3(points), 40, radius, 6), color, 0, 0, 0, emissive);
  const stones = (radius: number, count: number, color: number, x = 0, z = 0) =>
    Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * 2 * Math.PI;
      const m = mesh(new DodecahedronGeometry(0.15 + 0.05 * (i % 3), 0), color, x + Math.cos(angle) * radius, 0.05, z + Math.sin(angle) * radius, 0, 'stone');
      m.rotation.y = i;
      return m;
    });
  const pond = (radius: number, color: number, x = 0, z = 0) => mesh(cylinder(radius, radius, 0.05, 18), color, x, 0.03, z, 0x06302c);

  /** A curve with its tangent, stacked cubes, a sum of columns, a matrix and a spiral. */
  const landmarks: ((h: number, color: number, emissive: number) => Group)[] = [
    (h, c, e) => {
      const f = (x: number) => 0.12 + h * 1.15 * (1 - (x * 1.5) ** 2);
      const x0 = -0.3;
      const line = mesh(cylinder(0.028, 0.028, 1.15), 0xf4f6f4, x0, f(x0) + 0.07, 0);
      line.rotation.z = Math.atan(-4.5 * x0 * h * 1.15) - Math.PI / 2;
      const curve = Array.from({ length: 13 }, (_, i) => new Vector3(-0.6 + i * 0.1, f(-0.6 + i * 0.1), 0));
      return group(tube(curve, 0.065, c, e), line, mesh(new SphereGeometry(0.1, 8, 6), 0xe4572e, x0, f(x0), 0));
    },
    (h, c, e) => {
      const g = group();
      let y = 0.1;
      let w = h * 0.62;
      for (let i = 0; i < 6; i++, y += w, w *= 0.62) {
        const b = mesh(box(w, w, w), c, 0, y + w / 2, 0, e);
        b.rotation.y = i * 0.35;
        g.add(b);
      }
      return g;
    },
    (h, c, e) =>
      group(
        ...Array.from({ length: 7 }, (_, i) => {
          const y = h * (0.35 + 0.75 * Math.sin(((i + 0.6) / 7) * 2.6));
          return mesh(box(0.155, y, 0.34), c, (i - 3) * 0.17, 0.1 + y / 2, 0, e);
        }),
      ),
    (h, c, e) => {
      const w = h * 0.3;
      return group(
        ...Array.from({ length: 9 }, (_, n) => {
          const i = Math.floor(n / 3);
          const j = n % 3;
          return mesh(box(w, w, w), i === j ? 0xe4572e : c, (j - 1) * w * 1.22, 0.12 + w / 2 + (2 - i) * w * 1.22, 0, i === j ? 0 : e);
        }),
      );
    },
    (h, c, e) => {
      const spiral = Array.from({ length: 51 }, (_, i) => {
        const r = 0.48 * (1 - i / 58);
        return new Vector3(Math.cos(i * 0.38) * r, 0.12 + (h * 1.25 * i) / 50, Math.sin(i * 0.38) * r);
      });
      return group(tube(spiral, 0.055, c, e), mesh(cylinder(0.025, 0.025, h * 1.3), 0xf4f6f4, 0, 0.1 + h * 0.65, 0));
    },
  ];

  const peaks: Record<PeakObject['kind'], (h: number) => Group> = {
    lagoon: (h) => {
      const r = 0.55 + h * 0.28;
      return group(pond(r, 0x35d6d0), ...stones(r + 0.08, 12, 0xb9a88c), mesh(cylinder(r * 0.45, r * 0.45, 0.06, 14), 0x1fa9b8, 0, 0.035, 0), mesh(new TorusGeometry(0.42 * h * 0.6, 0.13, 5, 9, Math.PI), 0x9b8a72, 0, 0.05, -r, 0, 'stone'));
    },
    ice: (h) =>
      group(
        pond(0.62, 0xbfe8f2, 0.55, 0.65),
        ...stones(0.7, 9, 0xf2f6f8, 0.55, 0.65),
        mesh(cone(0.95, h * 1.15, 6), 0x8d99a6, -0.25, h * 0.57, -0.3, 0, 'stone'),
        mesh(cone(0.55, h * 0.68, 6), 0xffffff, -0.25, h * 0.83, -0.3),
        mesh(cone(0.6, h * 0.6, 6), 0xe9f1f5, 0.55, h * 0.3, -0.5),
      ),
    volcano: (h) => {
      const top = h * 1.05;
      const g = group(mesh(cylinder(0.42, 1.35, top, 9), 0x5a2f27, 0, top / 2, 0, 0, 'stone'), mesh(cylinder(0.45, 0.42, 0.1, 9), 0x3f201b, 0, top, 0), mesh(cylinder(0.34, 0.34, 0.06, 9), 0xffb02e, 0, top + 0.04, 0, 0xff5a00));
      for (const [turn, length] of [[1.15, 1], [0.2, 0.75], [2.3, 0.6]] as const) {
        const lava = mesh(box(0.17, 0.06, Math.hypot(0.95, top) * length), 0xff6a1f, 0, top * (1 - length / 2) + 0.03, 0.44 + (0.95 * length) / 2, 0xe03c00);
        lava.rotation.x = Math.atan2(top, 0.95);
        const side = group(lava);
        side.rotation.y = turn - 0.4;
        g.add(side);
      }
      for (let i = 0; i < 3; i++) {
        g.add(
          moving(mesh(ball(0.16 + 0.08 * i, 1), 0xcfc8c4, 0.1 * i, top + 0.35 + i * 0.32, 0), (node, now) => {
            const f = (now / 2600 + i / 3) % 1;
            node.position.y = top + 0.35 + f * 1.1;
            node.scale.setScalar(0.5 + f);
          }),
        );
      }
      return g;
    },
    crystal: (h) => {
      const g = group(...stones(1.05, 11, 0xd9d4ea));
      for (const [x, z, q, tilt] of [[0, 0, 1, 0.02], [0.42, 0.1, 0.72, -0.16], [-0.4, 0.12, 0.78, 0.16], [0.12, 0.48, 0.56, 0.1], [-0.2, -0.42, 0.66, -0.05], [0.5, -0.34, 0.5, -0.22], [-0.62, -0.25, 0.45, 0.25], [-0.25, 0.6, 0.36, 0.12]] as const) {
        const height = h * 1.35 * q;
        const r = 0.2 * q + 0.05;
        const c = group(mesh(cylinder(r, r, height, 6), 0xb03af2, 0, height / 2, 0, 0x3c0a72), mesh(cone(r, 0.2, 6), 0xf3c6ff, 0, height + 0.1, 0, 0x7a35a8));
        c.position.set(x, 0, z);
        c.rotation.z = tilt;
        g.add(c);
      }
      return g;
    },
    peaks: (h) => {
      const g = group(pond(0.5, 0x35c9c4, 0.35, 0.8));
      for (const [x, z, q, color] of [[-0.2, -0.3, 1, 0x9aa09e], [0.55, -0.25, 0.75, 0x858b89], [-0.75, 0.1, 0.62, 0x7a807e]] as const) {
        const height = h * 1.45 * q;
        const r = 0.78 * q + 0.15;
        g.add(mesh(cone(r, height, 6), color, x, height / 2, z, 0, 'stone'), mesh(cone(r * 0.36, height * 0.36, 6), 0xf7fafa, x, height * 0.825, z));
      }
      const fall = mesh(box(0.2, h * 0.75, 0.08), 0x9be8ee, 0.2, h * 0.36, 0.42, 0x0a3a40);
      fall.rotation.x = -0.32;
      return g.add(fall);
    },
    giant: (h) => {
      const g = group(mesh(cylinder(0.16, 0.28, h * 0.8, 7), 0x7a4a2c, 0, h * 0.4, 0, 0, 'wood'));
      for (const [x, y, z, q, color] of [[0, 1.1, 0, 0.62, 0xe8702a], [0.55, 0.85, 0.1, 0.45, 0xf0a534], [-0.55, 0.88, 0.12, 0.47, 0xd4552a], [0.1, 0.8, 0.5, 0.4, 0xf2b544], [-0.05, 0.95, -0.5, 0.45, 0xc9462a]] as const)
        g.add(mesh(ball(q * h * 0.72, 1), color, x * h * 0.72, y * h, z * h * 0.72, 0, 'leaves'));
      return g;
    },
  };

  const tree = ({ kind, scale: q, color, lean, angle }: TreeObject, colors: readonly number[]) => {
    if (kind === 'shard') {
      const g = group(mesh(cylinder(0.1 * q, 0.14 * q, 0.75 * q, 6), color, 0, 0.36 * q, 0, 0x3a0f66), mesh(cone(0.1 * q, 0.16 * q, 6), 0xf0ccff, 0, 0.81 * q, 0, 0x5a2a80), mesh(cylinder(0.07 * q, 0.1 * q, 0.4 * q, 6), color, 0.18 * q, 0.2 * q, 0.05, 0x3a0f66));
      g.rotation.set((lean - 0.5) * 0.4, angle, 0.12);
      return g;
    }
    const g = group();
    g.rotation.y = angle * 3;
    if (kind === 'palm') {
      const trunk = mesh(cylinder(0.035, 0.06, 0.85 * q, 5), 0x9a6b3f, 0.05, 0.42 * q, 0);
      trunk.rotation.z = -0.12;
      g.add(trunk, mesh(ball(0.05, 0), 0x7a4a26, 0.12, 0.8 * q, 0.05));
      for (let i = 0; i < 6; i++) {
        const leaf = mesh(cone(0.09 * q, 0.55 * q, 4), colors[i % 2] ?? color, 0.24 * q, 0, 0);
        leaf.rotation.z = -1.95;
        leaf.scale.z = 0.45;
        const side = group(leaf);
        side.position.set(0.1 * q, 0.86 * q, 0);
        side.rotation.y = i * 1.047;
        g.add(side);
      }
      return g;
    }
    g.add(mesh(cylinder(0.045, 0.07, 0.35 * q, 5), 0x7a5638, 0, 0.17 * q, 0));
    if (kind === 'round') return g.add(mesh(ball(0.36 * q, 1), color, 0, 0.6 * q, 0, 0, 'leaves'), mesh(ball(0.21 * q, 0), color, 0.18 * q, 0.42 * q, 0.1, 0, 'leaves'));
    for (let i = 0; i < 3; i++) {
      g.add(mesh(cone((0.38 - 0.08 * i) * q, 0.42 * q, 6), color, 0, (0.45 + 0.26 * i) * q, 0, 0, 'leaves'));
      if (kind === 'snowyPine') g.add(mesh(cone((0.27 - 0.06 * i) * q, 0.26 * q, 6), 0xf4f8fa, 0, (0.56 + 0.26 * i) * q, 0));
    }
    return g;
  };

  const gable = (width: number, length: number, color: number, x: number, y: number, z: number) => {
    return own(mesh(new CylinderGeometry(width, width, length, 3).rotateX(-Math.PI / 2).scale(1, 0.62, 1), color, x, y, z, 0, 'shingles'));
  };
  /** The house in the middle: it gets a chimney, a wing and a tower as the week goes on. */
  const house = ({ level, scale }: House, roof: number) => {
    const glass = night ? 0xffb84d : 0;
    const g = group(
      mesh(box(1.0, 0.7, 1.0), 0xb07a4e, 0, 0.35, 0, 0, 'wood'),
      gable(0.76, 1.2, roof, 0, 0.86, 0),
      mesh(box(0.28, 0.48, 0.04), 0x5b3a26, 0.12, 0.24, 0.51),
      mesh(box(0.2, 0.2, 0.04), 0xffe3a0, -0.27, 0.4, 0.51, glass),
      mesh(box(0.04, 0.24, 0.3), 0xffe3a0, 0.51, 0.4, 0, glass),
    );
    if (level >= 2) g.add(mesh(box(0.22, 0.7, 0.22), 0x9a8f88, 0.3, 1.2, -0.25, 0, 'stone'));
    if (level >= 4) g.add(mesh(box(0.6, 0.5, 0.6), 0xc08a5a, 0.7, 0.25, -0.1, 0, 'wood'), gable(0.46, 0.7, roof, 0.7, 0.6, -0.1), mesh(box(0.18, 0.18, 0.04), 0xffe3a0, 0.7, 0.28, 0.21, glass));
    if (level >= 6) g.add(mesh(cylinder(0.27, 0.3, 1.5, 8), 0xb9b2a6, -0.55, 0.75, -0.35, 0, 'stone'), own(mesh(cone(0.4, 0.6, 8), roof, -0.55, 1.78, -0.35, 0, 'shingles')), mesh(box(0.12, 0.2, 0.12), 0xffe3a0, -0.47, 1.2, -0.12, glass));
    // Along the edges of the sea tile.
    g.rotation.y = TILE_TURN - Math.PI / 2;
    g.scale.setScalar(scale);
    return g;
  };
  const decor = ({ kind, scale: q, angle }: Decor, leaves: number) => {
    const g =
      kind === 'stone'
        ? group(mesh(new DodecahedronGeometry(0.13 * q, 0), 0x9a958e, 0, 0.05, 0, 0, 'stone'), mesh(new DodecahedronGeometry(0.08 * q, 0), 0xb4aea6, 0.15 * q, 0.03, 0.06, 0, 'stone'))
        : group(mesh(ball(0.17 * q, 0), leaves, 0, 0.1 * q, 0, 0, 'leaves'), mesh(ball(0.12 * q, 0), leaves, 0.16 * q, 0.07 * q, 0.05, 0, 'leaves'));
    g.rotation.y = angle * 5;
    return g;
  };

  const buildings: Record<Building['kind'], (o: Building) => Group> = {
    camp: () => {
      const log = mesh(cylinder(0.03, 0.03, 0.34, 5), 0x6b4a30, 0.35, 0.04, 0.15);
      log.rotation.z = Math.PI / 2;
      return group(mesh(cone(0.42, 0.55, 4), 0xf2e6cf, -0.3, 0.27, -0.1), mesh(cone(0.09, 0.24, 5), 0xffa23e, 0.35, 0.13, 0.15, 0xff7a1e), log);
    },
    dock: ({ angle }) => {
      const sail = mesh(cone(0.33, 0.75, 3), 0xfaf6ec, 0.02, 0.58, 0.06);
      sail.scale.x = 0.12;
      const boat = moving(group(mesh(box(0.34, 0.16, 0.85), 0xc84b31), mesh(box(0.24, 0.05, 0.7), 0xf0dcb8, 0, 0.09, 0), mesh(cylinder(0.02, 0.02, 0.9, 5), 0x6b4a30, 0, 0.5, 0), sail), (node, now) => {
        node.position.y = -0.42 + Math.sin(now / 700) * 0.03;
      });
      boat.position.set(0.62, -0.42, 0.7);
      const g = group(...Array.from({ length: 6 }, (_, i) => mesh(box(0.5, 0.06, 0.17), 0xa87c52, 0, -0.22, i * 0.2, 0, 'wood')), ...[0.24, -0.24].map((x) => mesh(cylinder(0.04, 0.04, 0.5, 5), 0x6b4a30, x, -0.35, 1)), boat);
      g.rotation.y = Math.PI / 2 - angle;
      return g;
    },
    mill: () => {
      const wings = group(
        ...Array.from({ length: 4 }, (_, i) => {
          const wing = group(mesh(box(0.15, 0.72, 0.03), 0xfaf6ec, 0, 0.4, 0));
          wing.rotation.z = (i * Math.PI) / 2;
          return wing;
        }),
      );
      wings.position.set(0, 1.3, 0.36);
      return group(
        mesh(cylinder(0.24, 0.42, 1.3, 8), 0xeee3cf, 0, 0.65, 0, 0, 'stone'),
        mesh(cone(0.34, 0.36, 8), 0xb5533c, 0, 1.47, 0),
        moving(wings, (node, _now, dt) => {
          node.rotation.z -= dt * 0.7;
        }),
      );
    },
    lighthouse: () => {
      const g = group(
        mesh(cylinder(0.5, 0.65, 0.35, 7), 0x8b8f8c, 0, -0.1, 0, 0, 'stone'),
        mesh(cylinder(0.27, 0.36, 0.6, 10), 0xfaf6ec, 0, 0.36, 0),
        mesh(cylinder(0.23, 0.27, 0.55, 10), 0xd6452b, 0, 0.93, 0),
        mesh(cylinder(0.19, 0.23, 0.6, 10), 0xfaf6ec, 0, 1.5, 0),
        mesh(cylinder(0.3, 0.3, 0.06, 10), 0x3b4442, 0, 1.83, 0),
        mesh(cylinder(0.15, 0.15, 0.28, 8), 0xfff0b8, 0, 2, 0, 0xffc84a),
        mesh(cone(0.24, 0.24, 10), 0xd6452b, 0, 2.26, 0),
      );
      if (night) {
        const beam = new Mesh(cone(0.45, 3, 12), materials.beam);
        beam.rotation.z = Math.PI / 2;
        beam.position.x = 1.5;
        const lamp = moving(group(beam), (node, _now, dt) => {
          node.rotation.y += dt * 0.6;
        });
        lamp.position.y = 2.02;
        g.add(lamp);
      }
      return g;
    },
  };

  const objectOf = (o: IslandObject, theme: (typeof BIOMES)[Layout['biome']]): Group => {
    if (o.kind === 'landmark') {
      const shape = landmarks[o.shape]?.(o.height, o.gold ? 0xf6b63c : 0xf7f2e6, o.gold ? 0x7a4300 : 0) ?? group();
      // Slate steps under every landmark and nothing else, so that it stands out from the decoration.
      const g = group(own(mesh(cylinder(0.72, 0.76, 0.1, 12), 0x55648a, 0, 0.05, 0)), own(mesh(cylinder(0.6, 0.64, 0.1, 12), o.gold ? 0xd98f2a : 0x7f90b8, 0, 0.14, 0)), shape);
      g.rotation.y = TILE_TURN - Math.PI / 2 + 0.3;
      g.scale.setScalar(o.scale * PEDESTAL);
      return g;
    }
    if (o.kind === 'house') return house(o, theme.roof);
    if ('lean' in o) return tree(o, theme.trees);
    if ('scale' in o) return decor(o, theme.trees[0] ?? 0);
    if (!('height' in o)) return buildings[o.kind](o);
    const g = peaks[o.kind](o.height);
    g.scale.setScalar(0.72);
    return g;
  };
  return { mesh, objectOf };
}

/** Adds what the pixel art material reads: the colour, where a point is in its pattern, and the object it belongs to. */
function paint(source: BufferGeometry, { color = 0xffffff, pattern = 'plain', id = 0 }: { color?: number; pattern?: Pattern; id?: number }): BufferGeometry {
  const flat = source.index ? source.toNonIndexed() : source;
  flat.deleteAttribute('uv');
  flat.computeVertexNormals();
  const { r, g, b } = new Color(color);
  const position = flat.getAttribute('position');
  const normal = flat.getAttribute('normal');
  const colors: number[] = [];
  const patterns: number[] = [];
  for (let i = 0; i < position.count; i++) {
    const [x, y, z, nx, ny, nz] = [position.getX(i), position.getY(i), position.getZ(i), normal.getX(i), normal.getY(i), normal.getZ(i)];
    const side = Math.hypot(nx, nz);
    colors.push(r, g, b);
    // The ground plan on level faces, else along and up the wall.
    patterns.push(...(Math.abs(ny) > 0.8 || side === 0 ? [x, z] : [(z * nx - x * nz) / side, y]), PATTERN[pattern], id);
  }
  flat.setAttribute('color', new Float32BufferAttribute(colors, 3));
  flat.setAttribute('pattern', new Float32BufferAttribute(patterns, 4));
  return flat;
}

/** One mesh for each material, and one more for each part that moves by itself. */
function merge(root: Object3D, materials: Materials): Group {
  root.updateMatrixWorld(true);
  const toRoot = root.matrixWorld.clone().invert();
  const byMaterial = new Map<Material, BufferGeometry[]>();
  const out = new Group();
  const visit = (node: Object3D) => {
    if (node !== root && node.userData['move']) {
      const part = merge(node, materials);
      part.position.copy(node.position);
      part.quaternion.copy(node.quaternion);
      part.scale.copy(node.scale);
      part.userData['move'] = node.userData['move'];
      const holder = new Group().add(part);
      if (node.parent) holder.applyMatrix4(toRoot.clone().multiply(node.parent.matrixWorld));
      out.add(holder);
      return;
    }
    if (node instanceof Mesh) {
      const material = node.material as Material;
      const painted = paint(node.geometry as BufferGeometry, node.userData);
      byMaterial.set(material, [...(byMaterial.get(material) ?? []), painted.applyMatrix4(toRoot.clone().multiply(node.matrixWorld))]);
    }
    node.children.forEach(visit);
  };
  visit(root);
  for (const [material, geometries] of byMaterial) {
    const mesh = new Mesh(mergeGeometries(geometries), material);
    mesh.castShadow = mesh.receiveShadow = material !== materials.beam;
    out.add(mesh);
  }
  return out;
}

/** The island as two groups: what stood there before, and what is not in `known` and can grow out of the ground. */
export function buildIsland({ biome, radius, seed, objects }: Layout, materials: Materials, night: boolean, known?: ReadonlySet<string>): { old: Group; fresh: Group } {
  const theme = BIOMES[biome];
  const { mesh, objectOf } = shapes(materials, night);
  const terrain = (id: number, m: Mesh) => {
    m.userData['id'] = id;
    return m;
  };
  const coastal = (size: number, height: number, color: number, y: number, pattern: Pattern) => mesh(coast(cylinder(radius * size, radius * (size + 0.03), height, 90), seed), color, 0, y, 0, 0, pattern);
  const old = group(terrain(TERRAIN.ground, coastal(1, 0.3, theme.ground, -0.15, 'ground')), terrain(TERRAIN.shore, coastal(1.1, 0.3, theme.shore, -0.36, 'ground')));
  const sea = new Color(theme.sea);
  const shade = (f: number) => (f > 1 ? sea.clone().lerp(new Color(0xffffff), f - 1) : sea.clone().multiplyScalar(f)).getHex();
  const tile = group(terrain(TERRAIN.sea, mesh(box(TILE, 1.1, TILE), theme.sea, 0, -1.06, 0, 0, 'sea')));
  tile.rotation.y = TILE_TURN;
  // Two rings of lighter water breathe a little.
  const ring = (size: number, y: number, light: number, phase: number) =>
    moving(terrain(TERRAIN.sea, mesh(fitTile(coast(new CircleGeometry(radius * size, 90).rotateX(-Math.PI / 2), seed + phase)), shade(light), 0, y, 0, 0, 'water')), (node, now) => {
      node.scale.x = node.scale.z = 1 + Math.sin(now / 1300 + phase) * BREATH;
    });
  old.add(tile, ring(1.27, -0.505, 1.22, 0.4), ring(1.17, -0.5, 1.6, 0));
  const fresh = group();
  let id: number = TERRAIN.ground;
  const nextId = () => (id = id >= LAST_ID ? TERRAIN.ground + 1 : id + 1);
  for (const o of objects) {
    const g = objectOf(o, theme);
    g.position.set(o.x, 0, o.z);
    const whole = nextId();
    g.traverse((node) => {
      node.userData['id'] = node.userData['own'] ? nextId() : whole;
    });
    (known && !known.has(o.id) ? fresh : old).add(g);
  }
  return { old: merge(old, materials), fresh: merge(fresh, materials) };
}
