import { z } from 'zod';
import { compile } from '../expr.js';
import { SECANT_FN_MAX, type Pair } from './compute.js';

// The CSP has no unsafe-eval: stop zod probing `new Function` for its compiled fast path.
z.config({ jitless: true });

type Sliders = { sliders?: { name: string }[] | undefined };
const formula = (variables: (w: Sliders) => string[]) => (w: Sliders & { fn: string }, ctx: z.RefinementCtx) => {
  try {
    compile(w.fn, variables(w));
  } catch (error) {
    ctx.addIssue({ code: 'custom', path: ['fn'], message: (error as Error).message });
  }
};

const sentence = z.string().trim().min(1).max(300);
const intro = z.strictObject({ en: sentence, sv: sentence }).optional();
const caption = z.string().max(300).optional();

const slider = z
  .object({
    name: z.string().regex(/^[a-df-wz]$/, 'one letter, not e, x or y'),
    min: z.number(),
    max: z.number(),
    step: z.number().positive().optional(),
    value: z.number().optional(),
  })
  .refine((s) => s.min < s.max, 'min must be below max');

const plot = { fn: z.string().min(1), xMin: z.number().default(-5), xMax: z.number().default(5), caption };
const ordered = (w: { xMin: number; xMax: number }) => w.xMin < w.xMax;
const orderedIssue = { path: ['xMax'], message: 'xMax must be above xMin' };

const pointInside = (w: { xMin: number; xMax: number; at?: number | undefined }) => w.at === undefined || (w.at >= w.xMin && w.at <= w.xMax);
const pointIssue = { path: ['at'], message: 'at must be between xMin and xMax' };

const curve = z.object({
  fn: z.string().min(1),
  label: z.string().trim().max(40).regex(/[\p{L}\p{N}\p{P}\p{S}]/u, 'a label needs at least one visible character').refine((s) => !s.includes('$'), 'a label is plain text, without $').optional(),
});

const graphVariables = (w: Sliders) => ['x', ...(w.sliders ?? []).map((s) => s.name)];
const graph = z
  .object({
    type: z.literal('graph'),
    ...plot,
    sliders: z.array(slider).max(4).optional(),
    curves: z.array(curve).max(3, 'at most 3 curves besides fn').optional(),
    at: z.number().optional(),
    yMin: z.number().optional(),
    yMax: z.number().optional(),
    intro,
  })
  .refine(ordered, orderedIssue)
  .refine(pointInside, pointIssue)
  .refine(({ yMin, yMax }) => (yMin === undefined ? yMax === undefined : yMax !== undefined && yMin < yMax), { path: ['yMax'], message: 'yMin and yMax belong together, and yMax must be above yMin' })
  .superRefine(formula(graphVariables))
  .superRefine((w, ctx) => {
    const names = curveNames(w);
    w.curves?.forEach(({ fn }, i) => {
      try {
        compile(fn, graphVariables(w));
      } catch (error) {
        ctx.addIssue({ code: 'custom', path: ['curves', i, 'fn'], message: `${(error as Error).message} in "${fn}"` });
      }
      const name = names[i + 1] ?? '';
      if (names.indexOf(name) <= i) ctx.addIssue({ code: 'custom', path: ['curves', i, 'label'], message: `another curve is also called "${name}"` });
    });
  });

/** What the legend and the text call each curve, `fn` first. */
export const curveNames = (w: { fn: string; curves?: { fn: string; label?: string | undefined }[] | undefined }) => [w.fn, ...(w.curves ?? []).map((c) => c.label ?? c.fn)];

const surface = z
  .object({ type: z.literal('surface'), fn: z.string().min(1), range: z.number().positive().max(100).default(3), caption })
  .superRefine(formula(() => ['x', 'y']));

const tangent = z
  .object({ type: z.literal('tangent'), ...plot, at: z.number().optional(), h: z.number().optional() })
  .refine(ordered, orderedIssue)
  .refine(pointInside, pointIssue)
  // The margin is for rounding: 0.3 - 0.1 is a little less than 0.2.
  .refine(({ h, xMin, xMax }) => h === undefined || (h !== 0 && Math.abs(h) <= (xMax - xMin) * (1 + 1e-9)), {
    path: ['h'],
    message: 'h must be a number other than 0, no larger than the width of the graph (xMax - xMin)',
  })
  .refine(({ h, fn }) => h === undefined || fn.length <= SECANT_FN_MAX, { path: ['fn'], message: `at most ${SECANT_FN_MAX} characters together with h` })
  .superRefine(formula(() => ['x']));

const area = z
  .object({ type: z.literal('area'), ...plot, from: z.number().optional(), to: z.number().optional(), rectangles: z.int().min(1).max(100).default(4) })
  .refine(ordered, orderedIssue)
  .refine(({ xMin, xMax, from = xMin, to = xMax }) => xMin <= from && from < to && to <= xMax, {
    path: ['to'],
    message: 'from must be below to, both between xMin and xMax',
  })
  .superRefine(formula(() => ['x']));

const entry = z.number().min(-10).max(10);
const pair = z.tuple([entry, entry]);
const matrix = z.object({ type: z.literal('matrix'), matrix: z.tuple([pair, pair]), vectors: z.array(pair).max(4).default([]), caption });

const range = z.int().min(1).max(20).default(5);
const start = pair.default([2, 1]);
const fixed = z.boolean().default(false);
const fits = (points: readonly (readonly number[])[], w: { range: number }) => points.flat().every((n) => Math.abs(n) <= w.range);
const fitsIssue = (field: string) => ({ path: [field], message: 'every coordinate must fit in the picture, from -range to range' });

/** The steps of a story. Each says one thing and names what the picture then shows; what it does not name stays as it was. */
type Flags = { apply?: unknown; drop?: unknown };
const story = <S extends z.ZodRawShape>(state: S) => z
    .array(z.strictObject({ say: z.strictObject({ en: sentence, sv: sentence }), ...state }))
    .min(2)
    .max(12)
    .refine((story) => {
      const steps = story as readonly Flags[];
      const [drops, applies] = [steps.map((step) => step.drop), steps.map((step) => step.apply)];
      return !drops[0] && !applies[0] && drops.filter(Boolean).length < 2 && !applies.some((one, i) => one && applies[i + 1]);
    }, 'the first step has no apply or drop, drop comes once, and a step without apply stands between two with it')
    .optional();
const told = <K extends string>(w: { story?: readonly Partial<Record<K, unknown>>[] | undefined }, field: K) => (w.story ?? []).flatMap((step) => (step[field] === undefined ? [] : [step[field]]));
const flag = z.literal(true).optional();

/** Ready-made matrices to choose from, also when the numbers of `matrix` are fixed. */
const matrices = z.array(z.tuple([pair, pair])).max(8).default([]);
const hasWayBack = (w: { matrix: unknown; matrices: unknown[]; fixedMatrix: boolean }) => !w.fixedMatrix || w.matrices.length === 0 || w.matrices.some((one) => String(one) === String(w.matrix));
const wayBackIssue = { path: ['matrices'], message: 'with fixedMatrix, matrices must also contain matrix, or the student could not choose it again' };

// The figures for linear algebra are strict: a misspelt option would otherwise be left out without a word.
const eigen = z
  .strictObject({ type: z.literal('eigen'), matrix: z.tuple([pair, pair]), matrices, vector: start, fixedMatrix: fixed, fixedVectors: fixed, power: fixed, intro, story: story({ vector: pair.optional(), matrix: z.tuple([pair, pair]).optional(), apply: flag }), range, caption })
  .refine((w) => fits([w.vector], w), fitsIssue('vector'))
  .refine((w) => fits(told(w, 'vector') as Pair[], w), fitsIssue('story'))
  .refine(hasWayBack, wayBackIssue)
  .refine((w) => !(w.power && w.fixedVectors), { path: ['power'], message: 'power moves the vector, so it does not go with fixedVectors' });

const singular = z
  .strictObject({ type: z.literal('singular'), matrix: z.tuple([pair, pair]), matrices, fixedMatrix: fixed, story: story({ direction: pair.refine(([x, y]) => x !== 0 || y !== 0, 'a direction is not (0, 0)').optional(), apply: flag }), range, caption })
  .refine(hasWayBack, wayBackIssue);

const letter = z.string().regex(/^[a-z]$/, 'one lowercase letter');

const combination = z
  .strictObject({ type: z.literal('combination'), vectors: z.tuple([pair, pair]), weights: pair.default([1, 1]), weightNames: z.tuple([letter, letter]).default(['a', 'b']), fixedVectors: fixed, hideSpan: fixed, story: story({ weights: pair.optional(), vectors: z.tuple([pair, pair]).optional() }), range, caption })
  .refine((w) => fits(w.vectors, w), fitsIssue('vectors'))
  .refine((w) => fits((told(w, 'vectors') as Pair[][]).flat(), w), fitsIssue('story'));

const transform = z
  .strictObject({ type: z.literal('transform'), matrix: z.tuple([pair, pair]), matrices, vectors: z.array(pair).max(4).default([]), fixedMatrix: fixed, fixedVectors: fixed, hideArea: fixed, story: story({ matrix: z.tuple([pair, pair]).optional() }), range, caption })
  .refine((w) => fits(w.vectors, w), fitsIssue('vectors'))
  .refine(hasWayBack, wayBackIssue);

/** A letter, also with a hat. */
const vectorName = z.string().regex(/^[a-z]\u0302?$/, 'one lowercase letter, with or without a hat');
const point = z.array(entry).min(2).max(3);
const projection = z
  .strictObject({ type: z.literal('projection'), vector: point, onto: z.array(point).min(1).max(2), names: z.strictObject({ p: vectorName, a: vectorName }).default({ p: 'p', a: 'a' }), fixedVectors: fixed, story: story({ vector: point.optional(), degrees: z.int().min(0).max(359).optional(), drop: flag }), range, caption })
  .refine((w) => (told(w, 'vector') as number[][]).every((v) => v.length === w.vector.length), { path: ['story'], message: 'every vector needs as many coordinates as vector' })
  .refine((w) => fits(told(w, 'vector') as number[][], w), fitsIssue('story'))
  .refine((w) => w.onto.every((v) => v.length === w.vector.length), { path: ['onto'], message: 'every vector needs as many coordinates as vector' })
  .refine((w) => w.vector.length === 3 || w.onto.length === 1, { path: ['onto'], message: 'two vectors need three coordinates each' })
  .refine((w) => fits([w.vector], w), fitsIssue('vector'))
  .refine((w) => fits(w.onto, w), fitsIssue('onto'));

const fourier = z
  .strictObject({ type: z.literal('fourier'), values: z.array(z.number().min(-1000).max(1000)).min(2).max(16), terms: z.int().min(1).default(1), caption })
  .refine((w) => w.terms <= w.values.length, { path: ['terms'], message: 'at most as many terms as values' });

const cosine = z
  .strictObject({ type: z.literal('cosine'), term: z.int().min(0), size: z.int().min(2).max(16).default(8), value: z.number().min(-2).max(2).default(1), caption })
  .refine((w) => w.term < w.size, { path: ['term'], message: 'the terms are numbered from 0, so term must be below size' });

const steps = z.object({ type: z.literal('steps'), steps: z.array(z.string().min(1).max(2000)).min(1).max(30), caption });

/** The widget registry (README §5.2): each type's parameters, validated before anything renders. */
export const widgetSchema = z.discriminatedUnion('type', [graph, surface, tangent, area, matrix, eigen, combination, transform, projection, fourier, singular, cosine, steps]);

export type Widget = z.infer<typeof widgetSchema>;
export type GraphWidget = Extract<Widget, { type: 'graph' }>;
export type SurfaceWidget = Extract<Widget, { type: 'surface' }>;
export type TangentWidget = Extract<Widget, { type: 'tangent' }>;
export type AreaWidget = Extract<Widget, { type: 'area' }>;
export type MatrixWidget = Extract<Widget, { type: 'matrix' }>;
export type EigenWidget = Extract<Widget, { type: 'eigen' }>;
export type CombinationWidget = Extract<Widget, { type: 'combination' }>;
export type TransformWidget = Extract<Widget, { type: 'transform' }>;
export type ProjectionWidget = Extract<Widget, { type: 'projection' }>;
export type FourierWidget = Extract<Widget, { type: 'fourier' }>;
export type SingularWidget = Extract<Widget, { type: 'singular' }>;
export type CosineWidget = Extract<Widget, { type: 'cosine' }>;
export type StepsWidget = Extract<Widget, { type: 'steps' }>;

/** Restarts a widget whose definition the author changes in the preview, except `steps`, which would jump back to step 1. */
export const widgetKey = (widget: Widget) => (widget.type === 'steps' ? 'steps' : JSON.stringify(widget));

/** A widget the registry accepts, or the reasons it does not (shown to authors in the CMS preview). */
export function parseWidget(raw: unknown): { ok: true; widget: Widget } | { ok: false; errors: string[] } {
  const result = widgetSchema.safeParse(raw);
  return result.success
    ? { ok: true, widget: result.data }
    : { ok: false, errors: result.error.issues.map((i) => `${i.path.join('.') || 'widget'}: ${i.message}`) };
}
