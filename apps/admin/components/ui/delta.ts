export type Direction = 'up' | 'down' | 'flat';
export type Tone = 'good' | 'bad' | 'neutral';

/** The words of a change, per language: the caller owns them, so a change is never colour or arrow alone. */
export interface DeltaWords {
  up: string;
  down: string;
  flat: string;
}

export interface DeltaView {
  direction: Direction;
  tone: Tone;
  arrow: '▲' | '▼' | '–';
  text: string;
}

const ARROW = { up: '▲', down: '▼', flat: '–' } as const;

const amount = (n: number): string => (n >= 10 ? String(Math.round(n)) : String(Math.round(n * 10) / 10));

/**
 * How a figure changed. `better` says which way is good: more students is `up`, more errors is `down`, so a rise in errors is
 * red. Without `absolute` the change is a percentage; with it, the plain difference and its suffix (' ms', ' points').
 * A move under 0.5 % counts as no change; a non-finite input is no change too, so a missing figure never breaks a page.
 */
export function deltaView(value: number, previous: number, opts: { better: 'up' | 'down'; absolute?: string }, words: DeltaWords): DeltaView {
  const diff = value - previous;
  const flat = !Number.isFinite(diff) || diff === 0 || (opts.absolute === undefined && previous !== 0 && Math.abs(diff / previous) * 100 < 0.5);
  const direction: Direction = flat ? 'flat' : diff > 0 ? 'up' : 'down';
  const tone: Tone = direction === 'flat' ? 'neutral' : direction === opts.better ? 'good' : 'bad';
  if (direction === 'flat') return { direction, tone, arrow: ARROW.flat, text: words.flat };
  // From zero a percentage means nothing: say only which way it went.
  if (opts.absolute === undefined && previous === 0) return { direction, tone, arrow: ARROW[direction], text: words[direction] };
  const size = opts.absolute === undefined ? `${amount((Math.abs(diff) / Math.abs(previous)) * 100)}%` : `${amount(Math.abs(diff))}${opts.absolute}`;
  return { direction, tone, arrow: ARROW[direction], text: `${words[direction]} ${size}` };
}
