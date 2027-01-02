/** n/d in lowest terms, with d above 0. */
export type Fraction = readonly [n: number, d: number];
export type Rows = readonly (readonly Fraction[])[];
/** What a step does to the rows, which are numbered from 1: R₂ → R₂ + cR₁ is `add: [2, c, 1]`. */
export interface Operation {
  swap?: readonly [number, number] | undefined;
  scale?: readonly [number, Fraction] | undefined;
  add?: readonly [number, Fraction, number] | undefined;
}

const gcd = (a: number, b: number): number => (b === 0 ? Math.abs(a) : gcd(b, a % b));
export function fraction(n: number, d = 1): Fraction {
  const common = gcd(n, d) * Math.sign(d);
  return [n / common + 0, d / common];
}
export const plus = ([a, b]: Fraction, [c, d]: Fraction) => fraction(a * d + c * b, b * d);
export const times = ([a, b]: Fraction, [c, d]: Fraction) => fraction(a * c, b * d);
export const valueOf = ([n, d]: Fraction) => n / d;

/** A number of an author: a whole one, or "-1/3". */
export function readFraction(text: number | string): Fraction {
  const [n = 0, d = 1] = String(text).split('/').map(Number);
  return fraction(n, d);
}

export function operate(rows: Rows, { swap, scale, add }: Operation): Rows {
  if (swap) return rows.map((row, i) => (i === swap[0] - 1 ? (rows[swap[1] - 1] ?? row) : i === swap[1] - 1 ? (rows[swap[0] - 1] ?? row) : row));
  if (scale) return rows.map((row, i) => (i === scale[0] - 1 ? row.map((n) => times(n, scale[1])) : row));
  if (add) return rows.map((row, i) => (i === add[0] - 1 ? row.map((n, j) => plus(n, times(add[1], rows[add[2] - 1]?.[j] ?? [0, 1]))) : row));
  return rows;
}

/** The pivot positions, each as row and column from 0: the leading entries of the reduced row echelon form. */
export function pivotsOf(rows: Rows): [number, number][] {
  const found: [number, number][] = [];
  let left = rows;
  for (let j = 0; j < (rows[0]?.length ?? 0) && found.length < rows.length; j++) {
    const at = found.length;
    const from = left.findIndex((row, i) => i >= at && row[j]?.[0] !== 0);
    if (from < 0) continue;
    left = operate(left, { swap: [at + 1, from + 1] });
    const [n, d] = left[at]?.[j] ?? [1, 1];
    left = operate(left, { scale: [at + 1, fraction(d, n)] });
    for (let i = at + 1; i < rows.length; i++) left = operate(left, { add: [i + 1, times(left[i]?.[j] ?? [0, 1], [-1, 1]), at + 1] });
    found.push([at, j]);
  }
  return found;
}
