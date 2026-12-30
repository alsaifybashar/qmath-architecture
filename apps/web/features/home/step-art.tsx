import type { ReactNode } from 'react';

const line = (y: number, width: number) => <rect x="24" y={y} width={width} height="8" rx="4" fill="var(--qm-hairline)" />;

/** One small picture per step, in the order of `home.points`: a lesson, an answered question, an exam with a clock. */
const ART: readonly ReactNode[] = [
  <>
    <rect x="24" y="22" width="96" height="12" rx="6" fill="var(--qm-primary)" />
    {line(48, 192)}
    {line(64, 160)}
    <path className="qm-draw" pathLength="1" d="M24 116Q72 116 96 98T216 84" fill="none" stroke="var(--qm-primary)" strokeWidth="4" strokeLinecap="round" />
    <path d="M24 84V120H216" fill="none" stroke="var(--qm-border)" strokeWidth="2" strokeLinecap="round" />
  </>,
  <>
    {line(24, 128)}
    <rect x="24" y="48" width="88" height="32" rx="8" fill="var(--qm-bg)" stroke="var(--qm-hairline)" strokeWidth="2" />
    <rect x="128" y="48" width="88" height="32" rx="8" fill="var(--qm-bg)" stroke="var(--qm-good)" strokeWidth="3" />
    <path className="qm-draw" pathLength="1" d="M162 64l7 7 13-14" fill="none" stroke="var(--qm-good)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="24" y="96" width="192" height="12" rx="6" fill="var(--qm-hairline)" />
    <rect x="24" y="96" width="136" height="12" rx="6" fill="var(--qm-good)" className="qm-fill" />
  </>,
  <>
    {line(28, 104)}
    {line(48, 88)}
    {line(76, 104)}
    {line(96, 72)}
    <circle cx="180" cy="66" r="36" fill="var(--qm-bg)" stroke="var(--qm-primary)" strokeWidth="4" />
    <path className="qm-hands" d="M180 44V66L194 76" fill="none" stroke="var(--qm-primary)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
  </>,
];

export function StepArt({ step }: { step: number }) {
  return (
    <svg viewBox="0 0 240 132" aria-hidden="true" focusable="false">
      {ART[step]}
    </svg>
  );
}

/** Loose maths shapes behind the closing block. */
export function ClosingShapes() {
  return (
    <svg viewBox="0 0 1000 320" preserveAspectRatio="xMidYMid slice" className="qm-home-shapes" aria-hidden="true" focusable="false">
      <g fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="90" cy="80" r="34" />
        <path d="M90 80L114 56" />
        <path d="M190 270V200L260 270Z" />
        <path d="M40 220q20-48 40 0t40 0" />
        <path d="M250 60h40M270 40v40" />
        <path d="M900 60l40 22v46l-40 22-40-22V82zM900 106v44M900 106l40-24M900 106l-40-24" />
        <path d="M760 40q-14-14-20 6l-10 52q-6 20-20 6" />
        <path d="M790 270q50-130 100 0M780 270h130" />
        <path d="M950 230l30 30M980 230l-30 30" />
      </g>
    </svg>
  );
}
