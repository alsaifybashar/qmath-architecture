import type { ReactNode } from 'react';
import { deltaView, type DeltaWords } from './delta';

export type BadgeTone = 'good' | 'bad' | 'warn' | 'info' | 'neutral';

const ICON: Record<BadgeTone, string> = { good: '✓', bad: '✕', warn: '!', info: '↻', neutral: '•' };

/** A state is never colour alone: icon, word and colour together (WCAG 1.4.1). */
export function StatusBadge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
  return (
    <span className={`qa-badge qa-badge-${tone}`}>
      <span aria-hidden="true">{ICON[tone]}</span> {children}
    </span>
  );
}

/** A change since the last period: arrow, word and number, in the colour of whether it is good. */
export function Delta({ value, previous, better, absolute, words }: { value: number; previous: number; better: 'up' | 'down'; absolute?: string; words: DeltaWords }) {
  const view = deltaView(value, previous, absolute === undefined ? { better } : { better, absolute }, words);
  return (
    <span className={`qa-delta qa-delta-${view.tone}`}>
      <span aria-hidden="true">{view.arrow}</span> {view.text}
    </span>
  );
}

/** One figure with its label, its change and a note on what the change means. */
export function StatTile({ label, value, unit, delta, note }: { label: string; value: string; unit?: string; delta?: ReactNode; note?: string }) {
  return (
    <section className="qa-tile">
      <h2 className="qa-tile-label">{label}</h2>
      <p className="qa-tile-value">
        {value}
        {unit === undefined ? null : <span className="qa-tile-unit">{unit}</span>}
      </p>
      {delta === undefined && note === undefined ? null : (
        <p className="qa-tile-change">
          {delta}
          {note === undefined ? null : <span className="qa-muted">{note}</span>}
        </p>
      )}
    </section>
  );
}

/** The top of a page: where it is, what it is, one line of context and the actions. */
export function PageHeader({ title, crumb, meta, actions }: { title: string; crumb?: string; meta?: string; actions?: ReactNode }) {
  return (
    <header className="qa-pagehead">
      <div>
        {crumb === undefined ? null : <p className="qa-crumb">{crumb}</p>}
        <h1>{title}</h1>
        {meta === undefined ? null : <p className="qa-muted">{meta}</p>}
      </div>
      {actions === undefined ? null : <div className="qa-actions">{actions}</div>}
    </header>
  );
}

/** A wide table scrolls by itself instead of widening the page; the keyboard reaches the scroller too. */
export function ScrollTable({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="qo-scroll" role="group" aria-label={label} tabIndex={0}>
      {children}
    </div>
  );
}
