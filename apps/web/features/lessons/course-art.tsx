import type { ReactNode } from 'react';

// One diagram per subject, on a 160 by 120 sheet. Curves are computed from their functions, so they are mathematically true.
const ink = 'var(--qm-text)';
const violet = 'var(--qm-primary)';
const gold = 'var(--qm-art-gold)';
const round = { fill: 'none', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

type Point = readonly [number, number];
const n = (v: number) => Math.round(v * 10) / 10;
const path = (points: Point[]) => points.map(([x, y], i) => `${i ? 'L' : 'M'}${n(x)} ${n(y)}`).join('');
/** The points of a curve, `t` from `from` to `to`. */
const trace = (f: (t: number) => Point, from: number, to: number, steps = 48) => Array.from({ length: steps + 1 }, (_, i) => f(from + ((to - from) * i) / steps));

const line = (d: string, stroke = ink, width = 1.25, more: { opacity?: number; strokeDasharray?: string } = {}) => <path d={d} {...round} stroke={stroke} strokeWidth={width} {...more} />;
const area = (d: string, fill = violet, opacity = 0.22) => <path d={d} fill={fill} opacity={opacity} />;
const curve = (points: Point[], stroke = violet) => line(path(points), stroke, 2.5);
const dot = ([x, y]: Point, fill = violet, r = 3.2) => <circle key={`${x} ${y}`} cx={n(x)} cy={n(y)} r={r} fill={fill} stroke={ink} strokeWidth="1.25" />;
const halo = ([x, y]: Point) => <circle cx={n(x)} cy={n(y)} r="8" fill={violet} opacity="0.3" />;

/** An arrow head with its tip at `to`, pointing away from `from`. */
function head([x1, y1]: Point, [x, y]: Point, fill: string) {
  const a = Math.atan2(y - y1, x - x1);
  const back = (side: number): Point => [x - 8 * Math.cos(a + side), y - 8 * Math.sin(a + side)];
  return <path d={`${path([[x, y], back(0.45), back(-0.45)])}Z`} fill={fill} />;
}
const arrow = (from: Point, to: Point, stroke = violet) => (
  <>
    {line(path([from, [to[0] - (to[0] - from[0]) * 0.06, to[1] - (to[1] - from[1]) * 0.06]]), stroke, 2.5)}
    {head(from, to, stroke)}
  </>
);
const axes = (x: number, y: number) => line(`M10 ${y}H150M${x} 10V110`);
const label = (x: number, y: number, text: string, fill = ink) => (
  <text x={x} y={y} fill={fill} fontSize="12" fontStyle="italic" fontFamily="KaTeX_Math, 'Cambria Math', 'Times New Roman', serif" textAnchor="middle">
    {text}
  </text>
);

/** Linear algebra: the unit square and the parallelogram that a matrix sends it to, on the lattice. */
function vectors() {
  const o: Point = [46, 86];
  const a: Point = [94, 74];
  const b: Point = [70, 38];
  const sum: Point = [a[0] + b[0] - o[0], a[1] + b[1] - o[1]];
  const grid = Array.from({ length: 6 }, (_, i) => `M${22 + i * 24} 14V106`).join('') + Array.from({ length: 4 }, (_, i) => `M16 ${14 + i * 24}H146`).join('');
  return (
    <>
      {line(grid, ink, 0.6, { opacity: 0.18 })}
      {axes(o[0], o[1])}
      {area(`${path([o, a, sum, b])}Z`)}
      {line(path([a, sum, b]), ink, 1.25, { strokeDasharray: '2 3' })}
      {arrow(o, a)}
      {arrow(o, b, gold)}
      {label(100, 86, 'u')}
      {label(60, 36, 'v')}
      {dot(sum)}
      {dot(o, ink, 2.5)}
    </>
  );
}

/** Calculus: the area under a parabola between two points. */
function integral() {
  const f = (x: number): Point => [x, 30 + ((x - 72) * (x - 72)) / 70];
  const [a, b] = [f(40), f(116)];
  return (
    <>
      {area(`${path([[40, 94], ...trace(f, 40, 116), [116, 94]])}Z`, violet, 0.35)}
      {axes(24, 94)}
      {line(`M40 94V${n(a[1])}M116 94V${n(b[1])}`, ink, 1.25, { strokeDasharray: '2 3' })}
      {curve(trace(f, 26, 136))}
      {[a, b, [40, 94] as Point, [116, 94] as Point].map((p) => dot(p))}
      {label(40, 108, 'a')}
      {label(116, 108, 'b')}
    </>
  );
}

/** A slope field for y' = y(1 - y) with one solution through it. */
function slope() {
  const Y = (y: number) => 92 - y * 64;
  const ticks = [22, 40, 58, 76, 94, 112, 130, 146]
    .flatMap((x) =>
      [-0.15, 0.2, 0.5, 0.8, 1.2].map((y) => {
        const a = Math.atan((-y * (1 - y) * 64) / 40);
        return `M${n(x - 5 * Math.cos(a))} ${n(Y(y) - 5 * Math.sin(a))}L${n(x + 5 * Math.cos(a))} ${n(Y(y) + 5 * Math.sin(a))}`;
      }),
    )
    .join('');
  const solution = trace((x) => [x, Y(1 / (1 + Math.exp((78 - x) / 15)))], 14, 148);
  return (
    <>
      {axes(14, 92)}
      {line(`M14 ${Y(1)}H150`, ink, 1, { strokeDasharray: '2 3' })}
      {line(ticks, ink, 1.5, { opacity: 0.45 })}
      {curve(solution)}
      {dot([78, Y(0.5)], gold)}
    </>
  );
}

/** Analysis: a limit, with its epsilon band and delta interval. */
function limit() {
  const f = (x: number): Point => [x, 96 - 0.42 * x - 12 * Math.sin((x - 24) / 34)];
  const p = f(86);
  const top = f(104)[1];
  const bottom = f(68)[1];
  return (
    <>
      {area(`M24 ${n(top)}H150V${n(bottom)}H24Z`)}
      {area(`M68 100V${n(bottom)}H104V100Z`, gold, 0.35)}
      {axes(24, 100)}
      {line(`M24 ${n(p[1])}H${n(p[0])}V100`, ink, 1.25, { strokeDasharray: '2 3' })}
      {curve(trace(f, 30, 146))}
      <circle cx={p[0]} cy={n(p[1])} r="3.6" fill="var(--qm-bg)" stroke={violet} strokeWidth="2" />
      {label(15, p[1] + 4, 'L')}
      {label(86, 114, 'a')}
    </>
  );
}

/** Numerical methods: Newton's method, two tangents down to the root. */
function newton() {
  const k = 1 / 130;
  const Y = (x: number) => 88 - k * (x - 40) * (x - 14);
  const dY = (x: number) => -k * (2 * x - 54);
  const x0 = 128;
  const x1 = x0 + (88 - Y(x0)) / dY(x0);
  const x2 = x1 + (88 - Y(x1)) / dY(x1);
  return (
    <>
      {axes(18, 88)}
      {curve(trace((x) => [x, Y(x)], 18, 132))}
      {line(path([[x0, Y(x0)], [x1, 88]]), gold, 2)}
      {line(path([[x1, Y(x1)], [x2, 88]]), gold, 2)}
      {line(`M${x0} 88V${n(Y(x0))}M${n(x1)} 88V${n(Y(x1))}`, ink, 1.25, { strokeDasharray: '2 3' })}
      {halo([40, 88])}
      {[[x0, Y(x0)], [x1, Y(x1)], [x1, 88], [40, 88]].map((p) => dot(p as unknown as Point))}
      {label(x0, 102, 'x₀')}
      {label(x1, 102, 'x₁')}
    </>
  );
}

/** Probability: a histogram and the normal curve it tends to. */
function normal() {
  const Y = (x: number) => 96 - 70 * Math.exp(-((x - 80) * (x - 80)) / (2 * 24 * 24));
  const bars = [20, 35, 50, 65, 80, 95, 110, 125].map((x) => `M${x} 96V${n(Y(x + 7.5))}h15V96`).join('');
  return (
    <>
      {area(`${path([[56, 96], ...trace((x) => [x, Y(x)], 56, 104), [104, 96]])}Z`, violet, 0.35)}
      {line(bars, ink, 0.9, { opacity: 0.35 })}
      {line('M10 96H150')}
      {line(`M80 96V${n(Y(80))}`, ink, 1.25, { strokeDasharray: '2 3' })}
      {curve(trace((x) => [x, Y(x)], 12, 148))}
      {dot([80, Y(80)], gold)}
      {label(80, 111, 'μ')}
      {label(108, 111, 'μ+σ')}
    </>
  );
}

/** Abstract algebra: the rotations of a triangle. */
function symmetry() {
  const at = (deg: number, r: number): Point => [80 + r * Math.cos((deg * Math.PI) / 180), 66 + r * Math.sin((deg * Math.PI) / 180)];
  const corners = [-90, 30, 150].map((d) => at(d, 38));
  return (
    <>
      {area(`${path(corners)}Z`)}
      {line(`${path(corners)}Z`, violet, 2.5)}
      {line([-90, 30, 150].map((d) => path([at(d, 38), at(d + 180, 19)])).join(''), ink, 1, { strokeDasharray: '2 3' })}
      {[-90, 30, 150].map((d) => (
        <g key={d}>
          {curve(trace((t) => at(t, 49), d + 22, d + 92, 16), gold)}
          {head(at(d + 86, 49), at(d + 100, 49), gold)}
        </g>
      ))}
      {corners.map((p) => dot(p))}
      {dot(at(0, 0), ink, 2.5)}
    </>
  );
}

/** Physics: a pendulum and the forces on its bob. */
function pendulum() {
  const pivot: Point = [80, 14];
  const at = (deg: number, r = 72): Point => [pivot[0] + r * Math.sin((deg * Math.PI) / 180), pivot[1] + r * Math.cos((deg * Math.PI) / 180)];
  const bob = at(32);
  return (
    <>
      {line('M58 14H102M62 14l6-6M74 14l6-6M86 14l6-6')}
      {line(path([pivot, at(0)]), ink, 1, { strokeDasharray: '2 3' })}
      {line(path(trace((d) => at(d), -32, 32, 24)), ink, 1.25, { opacity: 0.45, strokeDasharray: '2 3' })}
      {line(path(trace((d) => at(d, 24), 0, 32, 12)), ink, 1.25)}
      {line(path([pivot, bob]), ink, 1.75)}
      <circle cx={n(at(-32)[0])} cy={n(at(-32)[1])} r="8" fill="none" stroke={ink} strokeWidth="1" opacity="0.35" />
      {arrow(bob, [bob[0], bob[1] + 32], gold)}
      {arrow(bob, at(32, 46))}
      <circle cx={n(bob[0])} cy={n(bob[1])} r="9" fill={violet} stroke={ink} strokeWidth="1.25" />
      {label(88, 50, 'θ')}
    </>
  );
}

/** Electromagnetics: the field of two opposite charges. Each field line of a dipole is a circle arc through both. */
function dipole() {
  const arcs = [-40, -18, 18, 40].map((h) => trace((t) => [48 + 64 * t, 60 + 4 * h * t * (1 - t)], 0, 1));
  return (
    <>
      {line('M48 60H112M48 60H14M112 60H146', violet, 1.75)}
      {arcs.map((points, i) => (
        <g key={i}>
          {line(path(points), violet, 1.75)}
          {head(points[23] as Point, points[27] as Point, violet)}
        </g>
      ))}
      {head([70, 60], [86, 60], violet)}
      <circle cx="48" cy="60" r="10" fill={gold} stroke={ink} strokeWidth="1.25" />
      <circle cx="112" cy="60" r="10" fill={violet} stroke={ink} strokeWidth="1.25" />
      {line('M43 60h10M48 55v10', violet, 2)}
      {line('M107 60h10', 'var(--qm-primary-text)', 2)}
    </>
  );
}

/** Multivariable calculus: a bell-shaped surface drawn as its mesh. */
function surface() {
  const at = (u: number, v: number): Point => [80 + (u - v) * 30, 78 + (u + v) * 14 - 56 * Math.exp(-2.2 * (u * u + v * v))];
  const marks = [-1, -0.67, -0.33, 0, 0.33, 0.67, 1];
  const mesh = marks.map((c) => path(trace((t) => at(c, t), -1, 1, 32)) + path(trace((t) => at(t, c), -1, 1, 32))).join('');
  return (
    <>
      {area(`${path([...trace((t) => at(t, -1), -1, 1, 32), ...trace((t) => at(1, t), -1, 1, 32), ...trace((t) => at(t, 1), 1, -1, 32), ...trace((t) => at(-1, t), 1, -1, 32)])}Z`)}
      {line(mesh, violet, 1)}
      {dot(at(0, 0), gold)}
    </>
  );
}

/** Discrete mathematics: a graph with a shortest path picked out. */
function graph() {
  const p: Point[] = [[22, 66], [56, 26], [60, 96], [96, 58], [128, 22], [138, 88]];
  const edges = [[0, 1], [0, 2], [1, 2], [1, 3], [2, 3], [1, 4], [3, 4], [3, 5], [4, 5], [2, 5]] as const;
  const d = (pairs: readonly (readonly [number, number])[]) => pairs.map(([a, b]) => path([p[a] as Point, p[b] as Point])).join('');
  return (
    <>
      {line(d(edges), ink, 1.25, { opacity: 0.55 })}
      {line(d([[0, 1], [1, 3], [3, 5]]), violet, 3)}
      {halo(p[5] as Point)}
      {p.map((point, i) => dot(point, i === 0 || i === 5 ? gold : violet, 6))}
    </>
  );
}

/** Complex numbers: a number on the unit circle, its angle and its parts. */
function plane() {
  const [o, z]: [Point, Point] = [[80, 60], [80 + 42 * Math.cos(Math.PI / 5), 60 - 42 * Math.sin(Math.PI / 5)]];
  const angle = trace((t) => [o[0] + 16 * Math.cos(t), o[1] - 16 * Math.sin(t)], 0, Math.PI / 5, 10);
  return (
    <>
      {area(`${path([o, ...angle])}Z`, violet, 0.35)}
      {axes(o[0], o[1])}
      <circle cx={o[0]} cy={o[1]} r="42" fill="none" stroke={violet} strokeWidth="2" />
      {line(`M${n(z[0])} 60V${n(z[1])}H80`, ink, 1.25, { strokeDasharray: '2 3' })}
      {arrow(o, z, gold)}
      {halo(z)}
      {dot(z, gold)}
      {label(z[0] + 10, z[1] - 6, 'z')}
      {label(101, 56, 'φ')}
      {label(72, 14, 'i')}
    </>
  );
}

/** Linear algebra: a matrix sends the unit circle to an ellipse, whose axes are the singular directions. */
function ellipse() {
  const turn = -Math.PI / 6;
  const at = (a: number, b: number, t: number): Point => [80 + a * Math.cos(t) * Math.cos(turn) - b * Math.sin(t) * Math.sin(turn), 60 + a * Math.cos(t) * Math.sin(turn) + b * Math.sin(t) * Math.cos(turn)];
  return (
    <>
      {axes(80, 60)}
      {area(path(trace((t) => at(56, 26, t), 0, 2 * Math.PI, 72)))}
      {curve(trace((t) => at(56, 26, t), 0, 2 * Math.PI, 72))}
      <circle cx="80" cy="60" r="26" fill="none" stroke={ink} strokeWidth="1.25" strokeDasharray="2 3" />
      {arrow([80, 60], at(56, 26, 0), gold)}
      {arrow([80, 60], at(56, 26, -Math.PI / 2))}
      {dot([80, 60], ink, 2.5)}
    </>
  );
}

/** Statistics: points and the line of least squares through them, with the residuals. */
function scatter() {
  const p: Point[] = [[30, 84], [44, 88], [52, 68], [66, 74], [78, 56], [92, 64], [104, 40], [118, 48], [134, 26]];
  const mean = (i: 0 | 1) => p.reduce((sum, q) => sum + q[i], 0) / p.length;
  const [mx, my] = [mean(0), mean(1)];
  const slope = p.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) / p.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  const Y = (x: number) => my + slope * (x - mx);
  return (
    <>
      {axes(18, 100)}
      {line(p.map(([x, y]) => path([[x, y], [x, Y(x)]])).join(''), ink, 1, { strokeDasharray: '2 3' })}
      {line(path([[22, Y(22)], [146, Y(146)]]), violet, 2.5)}
      {p.map((q) => dot(q))}
      {dot([mx, my], gold, 4)}
    </>
  );
}

/** Electromagnetic wave: the electric field up and down, the magnetic field across it, both in phase. */
function wave() {
  const phase = (x: number) => Math.sin(((x - 20) / 60) * Math.PI * 2);
  const e = (x: number): Point => [x, 60 - 36 * phase(x)];
  const b = (x: number): Point => [x - 16 * phase(x), 60 + 22 * phase(x)];
  const xs = Array.from({ length: 15 }, (_, i) => 20 + i * 8);
  return (
    <>
      {line(xs.map((x) => path([[x, 60], b(x)])).join(''), gold, 1.25)}
      {line(xs.map((x) => path([[x, 60], e(x)])).join(''), violet, 1.25, { opacity: 0.6 })}
      {line('M10 60H144')}
      {head([130, 60], [152, 60], ink)}
      {curve(trace(b, 20, 140, 72), gold)}
      {curve(trace(e, 20, 140, 72))}
      {label(35, 16, 'E')}
      {label(24, 90, 'B')}
    </>
  );
}

const ART = { ellipse, scatter, wave, vectors, curve: integral, slope, limit, newton, dice: normal, symmetry, pendulum, dipole, surface, graph, plane } satisfies Record<string, () => ReactNode>;

export type ArtName = keyof typeof ART;

// shortcut: the catalogue has no subject or icon field, so the drawing follows words in the title; add a field to the catalogue when authors need to choose.
const WORDS: [RegExp, ArtName][] = [
  [/multivar|flervar/i, 'surface'],
  [/differential equation|differentialekv/i, 'slope'],
  [/numeri/i, 'newton'],
  [/linear|linj|vector|vektor|matri/i, 'vectors'],
  [/real analysis|reell analys/i, 'limit'],
  [/calculus|analys|deriv|integral/i, 'curve'],
  [/discrete|diskret|graph|graf|logic|logik/i, 'graph'],
  [/probab|sannolik|statist/i, 'dice'],
  [/complex|komplex|trigonom/i, 'plane'],
  [/abstract|abstrakt|group|grupp/i, 'symmetry'],
  [/electro|elektro|magnet/i, 'dipole'],
  [/physic|fysik|mechanic|mekanik/i, 'pendulum'],
];

export function artFor(courseId: string, title: string): ArtName {
  const names = Object.keys(ART) as ArtName[];
  return WORDS.find(([words]) => words.test(title))?.[1] ?? names[[...courseId].reduce((sum, c) => sum + c.charCodeAt(0), 0) % names.length] ?? 'curve';
}

export const CourseArt = ({ name }: { name: ArtName }) => (
  <svg aria-hidden="true" viewBox="0 0 160 120">
    {ART[name]()}
  </svg>
);
