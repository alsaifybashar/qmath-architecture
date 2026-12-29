import type { ReactNode } from 'react';
import './pip.css';

export const POSES = ['idle', 'wave', 'cheer', 'sad', 'thinking', 'sleeping'] as const;
export type Pose = (typeof POSES)[number];

const ink = '#1e2335';
const cheek = '#ff7a88';
const arm = (cx: number, cy: number, rx: number, ry: number, deg: number) => (
  <ellipse cx={cx} cy={cy} rx={rx} ry={ry} transform={`rotate(${deg} ${cx} ${cy})`} fill="var(--qm-primary-edge)" />
);

const eyes = (y: number, pupil: number) => (
  <>
    <circle cx="44" cy={y} r="12" fill="#fff" />
    <circle cx="76" cy={y} r="12" fill="#fff" />
    <circle cx="46" cy={pupil} r="6" fill={ink} />
    <circle cx="78" cy={pupil} r="6" fill={ink} />
    <circle cx="48" cy={pupil - 3} r="2" fill="#fff" />
    <circle cx="80" cy={pupil - 3} r="2" fill="#fff" />
  </>
);

const cheeks = (opacity: number) => (
  <>
    <ellipse cx="30" cy="74" rx="6" ry="4" fill={cheek} opacity={opacity} />
    <ellipse cx="90" cy="74" rx="6" ry="4" fill={cheek} opacity={opacity} />
  </>
);

const FACES: Record<Pose, ReactNode> = {
  idle: (
    <>
      {eyes(58, 60)}
      {cheeks(0.45)}
      <path d="M51 75Q60 84 69 75" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  cheer: (
    <>
      <path d="M33 62Q44 48 55 62M65 62Q76 48 87 62" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
      {cheeks(0.55)}
      <path d="M47 70Q60 90 73 70Z" fill={ink} />
      <ellipse cx="60" cy="78" rx="6" ry="3.2" fill={cheek} />
    </>
  ),
  sad: (
    <>
      {eyes(60, 64)}
      <path d="M32 50L52 44M88 50L68 44" stroke="var(--qm-primary-edge)" strokeWidth="4" strokeLinecap="round" />
      <path d="M51 82Q60 73 69 82" fill="none" stroke={ink} strokeWidth="4" strokeLinecap="round" />
    </>
  ),
  thinking: (
    <>
      {eyes(58, 53)}
      {cheeks(0.45)}
      <path d="M52 78H66" stroke={ink} strokeWidth="4" strokeLinecap="round" />
      <circle cx="98" cy="22" r="3" fill="var(--qm-muted)" />
      <circle cx="106" cy="12" r="5" fill="var(--qm-muted)" />
    </>
  ),
  sleeping: (
    <>
      <path d="M33 58Q44 68 55 58M65 58Q76 68 87 58" fill="none" stroke="#fff" strokeWidth="5" strokeLinecap="round" />
      {cheeks(0.55)}
      <ellipse cx="60" cy="77" rx="5" ry="4" fill={ink} />
      <path d="M92 20H100L92 29H100M105 5H111L105 12H111" fill="none" stroke="var(--qm-muted)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  wave: null,
};
FACES.wave = FACES.idle;

const ARMS: Record<Pose, ReactNode> = {
  idle: <>{arm(12, 84, 8, 13, 18)}{arm(108, 84, 8, 13, -18)}</>,
  wave: <>{arm(12, 84, 8, 13, 18)}{arm(110, 48, 8, 14, 32)}</>,
  cheer: <>{arm(10, 46, 8, 14, -30)}{arm(110, 46, 8, 14, 30)}</>,
  thinking: <>{arm(12, 84, 8, 13, 18)}{arm(82, 88, 8, 13, 40)}</>,
  sleeping: <>{arm(14, 88, 8, 13, 8)}{arm(106, 88, 8, 13, -8)}</>,
  sad: <>{arm(14, 88, 8, 13, 8)}{arm(106, 88, 8, 13, -8)}</>,
};

/** Formla's character. Decoration only: it is hidden from screen readers and never carries a message. */
export function Pip({ pose = 'idle', size = 120 }: { pose?: Pose; size?: number }) {
  return (
    <svg viewBox="0 0 120 132" className="qm-pip" width={size} height={(size * 132) / 120} aria-hidden="true" focusable="false" data-pose={pose}>
      <ellipse cx="60" cy="125" rx="38" ry="6" fill="var(--qm-hairline)" />
      <ellipse cx="42" cy="116" rx="14" ry="8" fill="var(--qm-primary-edge)" />
      <ellipse cx="78" cy="116" rx="14" ry="8" fill="var(--qm-primary-edge)" />
      <path d="M60 22C58 10 68 3 78 8" fill="none" stroke="var(--qm-primary-edge)" strokeWidth="6" strokeLinecap="round" />
      <circle cx="79" cy="8" r="6" fill="#ffc53d" />
      <rect x="14" y="20" width="92" height="98" rx="42" fill="var(--qm-primary)" />
      <ellipse cx="60" cy="98" rx="28" ry="17" fill="#fff" opacity=".92" />
      <text x="60" y="107" textAnchor="middle" fontFamily="Georgia, 'Times New Roman', serif" fontSize="26" fontWeight="700" fill="#3f31b5">
        π
      </text>
      {FACES[pose]}
      {ARMS[pose]}
    </svg>
  );
}
