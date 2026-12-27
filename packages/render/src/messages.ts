export type RenderLocale = 'en' | 'sv';

const MESSAGES = {
  en: {
    loading: 'Loading the visualization…',
    unavailable: 'This visualization could not be shown.',
    graphOf: (fn: string) => `Graph of y = ${fn}`,
    graphsOf: (names: string) => `Graphs of ${names}`,
    surfaceOf: (fn: string) => `Surface z = ${fn}`,
    noValue: (x: string) => `The curve has no value at x = ${x}.`,
    missing: 'no value',
    outside: (value: string) => `${value} (outside the picture)`,
    slope: (point: string, slope: string) => `Point ${point}. Slope of the tangent: ${slope}.`,
    noSlope: (point: string) => `Point ${point}. The slope is not defined here.`,
    tangent: 'Tangent',
    secant: 'Secant',
    secantSlope: (point: string, slope: string) => `Second point ${point}. Slope of the secant: ${slope}.`,
    noSecant: {
      samePoint: () => 'No secant: it needs two points.',
      noStart: () => 'No secant: the curve has no value at x.',
      outside: (end: string) => `No secant: x + h = ${end} is outside the graph.`,
      noEnd: (end: string) => `No secant: the curve has no value at x + h = ${end}.`,
      inexact: () => 'No secant: its slope cannot be calculated accurately with this h.',
    },
    from: 'From a',
    to: 'To b',
    rectangles: 'Rectangles n',
    area: (from: string, to: string, n: number) => `Area between the curve and the x-axis from ${from} to ${to}, ${n} ${n === 1 ? 'rectangle' : 'rectangles'}.`,
    sum: (sum: string) => `Sum: ${sum}.`,
    noSum: 'The sum is not defined: the curve has no value in the middle of a rectangle.',
    matrixOf: (row1: string, row2: string) => `The unit square moved by the matrix with rows ${row1} and ${row2}.`,
    determinant: (det: string) => `Determinant: ${det}.`,
    rotate: 'Rotation',
    play: 'Play',
    pause: 'Pause',
    nextStep: 'Next step',
    showAll: 'Show all steps',
    reset: 'Start over',
    stepOf: (n: number, total: number) => `Step ${n} of ${total}`,
    power: (mantissa: string, exponent: string) => `${mantissa} times 10 to the power of ${exponent}`,
  },
  sv: {
    loading: 'Laddar visualiseringen…',
    unavailable: 'Visualiseringen kunde inte visas.',
    graphOf: (fn: string) => `Graf för y = ${fn}`,
    graphsOf: (names: string) => `Grafer för ${names}`,
    surfaceOf: (fn: string) => `Yta z = ${fn}`,
    noValue: (x: string) => `Kurvan har inget värde i x = ${x}.`,
    missing: 'saknar värde',
    outside: (value: string) => `${value} (utanför bilden)`,
    slope: (point: string, slope: string) => `Punkt ${point}. Tangentens lutning: ${slope}.`,
    noSlope: (point: string) => `Punkt ${point}. Lutningen är inte definierad här.`,
    tangent: 'Tangent',
    secant: 'Sekant',
    secantSlope: (point: string, slope: string) => `Andra punkten ${point}. Sekantens lutning: ${slope}.`,
    noSecant: {
      samePoint: () => 'Ingen sekant: den behöver två punkter.',
      noStart: () => 'Ingen sekant: kurvan har inget värde i x.',
      outside: (end: string) => `Ingen sekant: x + h = ${end} ligger utanför grafen.`,
      noEnd: (end: string) => `Ingen sekant: kurvan har inget värde i x + h = ${end}.`,
      inexact: () => 'Ingen sekant: dess lutning kan inte beräknas noggrant med detta h.',
    },
    from: 'Från a',
    to: 'Till b',
    rectangles: 'Rektanglar n',
    area: (from: string, to: string, n: number) => `Arean mellan kurvan och x-axeln från ${from} till ${to}, ${n} ${n === 1 ? 'rektangel' : 'rektanglar'}.`,
    sum: (sum: string) => `Summa: ${sum}.`,
    noSum: 'Summan är inte definierad: kurvan saknar värde mitt i en rektangel.',
    matrixOf: (row1: string, row2: string) => `Enhetskvadraten avbildad med matrisen med raderna ${row1} och ${row2}.`,
    determinant: (det: string) => `Determinant: ${det}.`,
    rotate: 'Rotation',
    play: 'Spela',
    pause: 'Pausa',
    nextStep: 'Nästa steg',
    showAll: 'Visa alla steg',
    reset: 'Börja om',
    stepOf: (n: number, total: number) => `Steg ${n} av ${total}`,
    power: (mantissa: string, exponent: string) => `${mantissa} gånger 10 upphöjt till ${exponent}`,
  },
} satisfies Record<RenderLocale, unknown>;

export type RenderMessages = (typeof MESSAGES)['en'];

export function renderMessages(locale: RenderLocale): RenderMessages {
  return MESSAGES[locale];
}

/**
 * Up to three decimals with the locale's decimal sign; very large and very small numbers as 1.235·10⁶. Anything below
 * `noise` counts as a rounding error and becomes 0.
 */
export function formatNumber(n: number, locale: RenderLocale, noise = 1e-10): string {
  const size = Math.abs(n);
  if (size === 0 || size < noise) return '0';
  if (size >= 1e-4 && size < 1e6) {
    return n.toLocaleString(locale, { maximumFractionDigits: 3, maximumSignificantDigits: 3, roundingPriority: 'morePrecision', useGrouping: false });
  }
  const [mantissa, exponent = ''] = n.toExponential(3).split('e');
  const power = [...exponent.replace('+', '')].map((c) => (c === '-' ? '⁻' : '⁰¹²³⁴⁵⁶⁷⁸⁹'[Number(c)])).join('');
  return `${Number(mantissa).toLocaleString(locale, { maximumFractionDigits: 3 })}·10${power}`;
}

/** `formatNumber` for screen readers, which read raised digits wrong or not at all: "minus 1.235 times 10 to the power of 6". */
export const sayNumber: typeof formatNumber = (n, locale, noise) => {
  const seen = formatNumber(n, locale, noise);
  if (!seen.includes('·')) return seen;
  const [mantissa = '', exponent = ''] = Math.abs(n).toExponential(3).split('e');
  const power = renderMessages(locale).power(Number(mantissa).toLocaleString(locale), exponent.replace('+', '').replace('-', 'minus '));
  return n < 0 ? `minus ${power}` : power;
};

/** "1.5, 2" in English and "1,5; 2" in Swedish. */
export const formatList = (numbers: readonly number[], locale: RenderLocale, format = formatNumber) =>
  numbers.map((n) => format(n, locale)).join(locale === 'sv' ? '; ' : ', ');

export const formatPoint = (point: readonly number[], locale: RenderLocale, format = formatNumber) => `(${formatList(point, locale, format)})`;
