import { Pip } from '../../components/mascot/pip';

const bump = (x: number, at: number, width: number) => Math.exp(-(((x - at) / width) ** 2));
/* y grows downwards, so a hill is a minimum here. */
const hill = (x: number) => 590 - 230 * bump(x, 255, 135) - 95 * bump(x, 640, 120);
const hillsBehind = (x: number) => 520 - 120 * bump(x, 470, 110) - 60 * Math.sin(x / 95);

/* One of the points is the top, x = 255. */
const points = (f: (x: number) => number) => Array.from({ length: 151 }, (_, i) => i * 10 - 405).map((x) => `${x} ${f(x).toFixed(1)}`).join('L');
const HILL = points(hill);
const ground = (line: string) => `M-405 1500L${line}L1095 1500Z`;

const TOP = { x: 255, y: hill(255) };
const BALL = { x: 372, y: hill(372) };
const angle = Math.atan(hill(372.5) - hill(371.5));
const [dx, dy] = [92 * Math.cos(angle), 92 * Math.sin(angle)];

const grid = Array.from({ length: 23 }, (_, i) => `M${i * 68 - 408} -200V900M-400 ${i * 68 - 188}H1100`).join('');
const STARS = [[60, 205], [130, 265], [205, 120], [330, 90], [420, 170], [510, 110], [600, 210], [640, 90], [90, 390], [560, 300], [40, 300], [470, 60]];

function Label({ x, y, children }: { x: number; y: number; children: string }) {
  return (
    <g className="qm-night-label">
      <rect x={x} y={y} width="100" height="38" rx="10" />
      <text x={x + 50} y={y + 26} textAnchor="middle">
        {children}
      </text>
    </g>
  );
}

/** A graph as a landscape at night: Pip stands where the slope is zero, and the ball lies where it is negative. Drawn twice: whole, and Pip alone for the band on a phone. */
export function AuthScene() {
  return (
    <>
      <svg className="qm-auth-wide" viewBox="0 130 680 770" preserveAspectRatio="xMidYMin slice" aria-hidden="true" focusable="false">
        <g id="qm-night-scene">
          <path className="qm-night-grid" d={grid} />
          {STARS.map(([x, y], i) => (
            <circle key={i} className={i % 4 ? 'qm-night-star' : 'qm-night-gold'} cx={x} cy={y} r={i % 3 ? 2 : 3.2} />
          ))}
          <path className="qm-night-behind" d={ground(points(hillsBehind))} />
          <path className="qm-night-hill" d={ground(HILL)} />
          <path className="qm-night-curve" d={`M${HILL}`} />
          <path className="qm-night-slope" d={`M${TOP.x - 105} ${TOP.y}h210`} />
          <g transform={`translate(${TOP.x - 60} ${(TOP.y - 122).toFixed(1)})`}>
            <Pip pose="wave" />
          </g>
          <path className="qm-night-slope" d={`M${(BALL.x - dx).toFixed(1)} ${(BALL.y - dy).toFixed(1)}l${(2 * dx).toFixed(1)} ${(2 * dy).toFixed(1)}`} />
          <circle className="qm-night-gold" cx={BALL.x} cy={BALL.y} r="10" />
        </g>
        <Label x={TOP.x - 178} y={TOP.y - 76}>f ′(x) = 0</Label>
        <Label x={BALL.x + 38} y={BALL.y - 50}>{'f ′(x) < 0'}</Label>
      </svg>
      <svg className="qm-auth-band" viewBox="130 222 250 210" preserveAspectRatio="xMaxYMid meet" aria-hidden="true" focusable="false">
        <use href="#qm-night-scene" />
      </svg>
    </>
  );
}
