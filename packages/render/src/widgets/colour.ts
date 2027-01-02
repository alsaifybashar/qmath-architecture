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
