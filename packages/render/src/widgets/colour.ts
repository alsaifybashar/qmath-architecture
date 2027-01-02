export type Colour = readonly [number, number, number];

/** The columns v₂ and v₃ of the basis of YCbCr; v₁ is (1, 1, 1). */
const [GB, BB, RR, GR] = [-0.34413, 1.772, 1.402, -0.71414];

export const toRgb = ([y, cb, cr]: Colour): Colour => [y + RR * cr, y + GB * cb + GR * cr, y + BB * cb];

/** The coordinates of a colour in the basis of YCbCr. */
export function toYcbcr([r, g, b]: Colour): Colour {
  const [ofBlue, ofRed] = [-GB / BB, -GR / RR];
  const y = (g + ofBlue * b + ofRed * r) / (1 + ofBlue + ofRed);
  return [y, (b - y) / BB, (r - y) / RR];
}

/** Whether a screen can show it, as far as one decimal tells. */
export const isShown = (rgb: Colour) => rgb.every((n) => n > -0.05 && n < 255.05);
/** The nearest colour that a screen has. */
export const onScreen = (rgb: Colour) => `rgb(${rgb.map((n) => Math.round(Math.min(255, Math.max(0, n)))).join(' ')})`;

export type Hue = 'red' | 'orange' | 'yellow' | 'green' | 'turquoise' | 'blue' | 'purple' | 'pink';
const HUES: readonly [number, Hue][] = [[15, 'red'], [45, 'orange'], [70, 'yellow'], [165, 'green'], [200, 'turquoise'], [255, 'blue'], [290, 'purple'], [345, 'pink'], [360, 'red']];

/** What the colour looks like, in rough words, for who cannot see it: its hue, and whether it is dark or light. */
export function nameOf(rgb: Colour): { hue: Hue | 'black' | 'white' | 'gray'; shade?: 'dark' | 'light' } {
  const [r, g, b] = rgb.map((n) => Math.min(255, Math.max(0, n))) as [number, number, number];
  const [most, least] = [Math.max(r, g, b), Math.min(r, g, b)];
  if (most < 25) return { hue: 'black' };
  if (least > 240) return { hue: 'white' };
  const middle = (most + least) / 2;
  const shade = middle < 75 ? { shade: 'dark' as const } : middle > 190 ? { shade: 'light' as const } : {};
  const wide = most - least;
  if (wide < 25) return { hue: 'gray', ...shade };
  const angle = 60 * (most === r ? ((g - b) / wide + 6) % 6 : most === g ? (b - r) / wide + 2 : (r - g) / wide + 4);
  return { hue: HUES.find(([end]) => angle < end)?.[1] ?? 'red', ...shade };
}
