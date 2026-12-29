import type { CSSProperties } from 'react';
import './pip.css';

const COLORS = ['var(--qm-primary)', 'var(--qm-good)', 'var(--qm-accent)'];
const PIECES = Array.from({ length: 18 }, (_, i) => {
  const angle = (i / 18) * 2 * Math.PI;
  const reach = 6 + (i % 3) * 1.5;
  return { '--qm-x': `${(Math.cos(angle) * reach).toFixed(2)}rem`, '--qm-y': `${(Math.sin(angle) * reach + 2).toFixed(2)}rem`, background: COLORS[i % 3] } as CSSProperties;
});

/** One burst from the middle of the nearest positioned parent. Decoration only; not there under reduced motion. */
export function Confetti() {
  return (
    <span className="qm-confetti" aria-hidden="true">
      {PIECES.map((style, i) => (
        <i key={i} style={style} />
      ))}
    </span>
  );
}
