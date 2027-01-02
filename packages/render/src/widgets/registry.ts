import { z } from 'zod';
import { compile } from '../expr.js';
import { dot, isZero, rank } from './linear.js';
import { operate, readFraction, type Rows } from './rows.js';
import { applyMatrix, SECANT_FN_MAX, type Pair } from './compute.js';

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
const direction = pair.refine(([x, y]) => x !== 0 || y !== 0, 'a direction is not (0, 0)');
const matrix = z.object({ type: z.literal('matrix'), matrix: z.tuple([pair, pair]), vectors: z.array(pair).max(4).default([]), caption });

const range = z.int().min(1).max(20).default(5);
const start = pair.default([2, 1]);
const fixed = z.boolean().default(false);
const fits = (points: readonly (readonly number[])[], w: { range: number }) => points.flat().every((n) => Math.abs(n) <= w.range);
const fitsIssue = (field: string) => ({ path: [field], message: 'every coordinate must fit in the picture, from -range to range' });

type Flags = { apply?: unknown; drop?: unknown };
/** The steps of a story. Each says one thing and names what the picture then shows; what it does not name stays as it was. */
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
  .refine((w) => !(w.power && w.fixedVectors), { path: ['power'], message: 'power moves the vector, so it does not go with fixedVectors' })
  .refine((w) => {
    let [matrix, vector, wasApplied] = [w.matrix, w.vector, false];
    return !w.power || (w.story ?? []).every((step) => {
      const image = applyMatrix(matrix, vector);
      const [x, y] = step.vector ?? vector;
      // An author writes 1/3 with a few decimals.
      const isNext = !wasApplied || step.apply || (Math.abs(image[0] * y - image[1] * x) <= 1e-3 * Math.hypot(...image) * Math.hypot(x, y) && (isZero([x, y]) === isZero(image)));
      [matrix, vector, wasApplied] = [step.matrix ?? matrix, step.vector ?? vector, step.apply === true];
      return isNext;
    });
  }, { path: ['story'], message: 'with power, the step after apply gives the new vector: Av divided by a number' });

const singular = z
  .strictObject({ type: z.literal('singular'), matrix: z.tuple([pair, pair]), matrices, fixedMatrix: fixed, story: story({ direction: direction.optional(), apply: flag }), range, caption })
  .refine(hasWayBack, wayBackIssue);

const letter = z.string().regex(/^[a-z]$/, 'one lowercase letter');

const combination = z
  .strictObject({ type: z.literal('combination'), vectors: z.tuple([pair, pair]), weights: pair.default([1, 1]), weightNames: z.tuple([letter, letter]).default(['a', 'b']), fixedVectors: fixed, hideSpan: fixed, intro, story: story({ weights: pair.optional(), vectors: z.tuple([pair, pair]).optional() }), range, caption })
  .refine((w) => fits(w.vectors, w), fitsIssue('vectors'))
  .refine((w) => fits((told(w, 'vectors') as Pair[][]).flat(), w), fitsIssue('story'));

const transform = z
  .strictObject({ type: z.literal('transform'), matrix: z.tuple([pair, pair]), matrices, vectors: z.array(pair).max(4).default([]), fixedMatrix: fixed, basis: z.tuple([pair, pair]).optional(), fixedVectors: fixed, hideArea: fixed, name: z.string().regex(/^[A-Z]$/, 'one capital letter').optional(), line: direction.optional(), names: z.array(letter).optional(), columns: fixed, intro, story: story({ matrix: z.tuple([pair, pair]).optional() }), range, caption })
  .refine((w) => fits(w.vectors, w), fitsIssue('vectors'))
  .refine((w) => !w.basis || fits(w.basis, w), fitsIssue('basis'))
  .refine((w) => !w.basis || rank(...w.basis) === 2, { path: ['basis'], message: 'the two vectors must not lie on one line' })
  .refine((w) => !w.basis || w.vectors.length === 0, { path: ['vectors'], message: 'vectors does not go with basis' })
  .refine((w) => !w.columns || (w.vectors.length === 0 && !w.basis && !w.hideArea), { path: ['columns'], message: 'columns does not go with vectors, basis or hideArea' })
  .refine((w) => !w.names || (w.names.length === w.vectors.length && new Set(w.names).size === w.names.length), { path: ['names'], message: 'give each vector its own name' })
  .refine(hasWayBack, wayBackIssue);

/** A letter, also with a hat. */
const vectorName = z.string().regex(/^[a-z]\u0302?$/, 'one lowercase letter, with or without a hat');
const point = z.array(entry).min(2).max(3);
const projection = z
  .strictObject({ type: z.literal('projection'), vector: point, onto: z.array(point).min(1).max(2), names: z.strictObject({ p: vectorName, a: vectorName, b: vectorName.optional() }).default({ p: 'p', a: 'a' }), angle: fixed, fixedVectors: fixed, intro, story: story({ vector: point.optional(), degrees: z.int().min(0).max(359).optional(), drop: flag }), range, caption })
  .refine((w) => (told(w, 'vector') as number[][]).every((v) => v.length === w.vector.length), { path: ['story'], message: 'every vector needs as many coordinates as vector' })
  .refine((w) => fits(told(w, 'vector') as number[][], w), fitsIssue('story'))
  .refine((w) => w.onto.every((v) => v.length === w.vector.length), { path: ['onto'], message: 'every vector needs as many coordinates as vector' })
  .refine((w) => (w.angle ? w.vector.length === 2 && !(w.story ?? []).some((step) => 'drop' in step) : w.names.b === undefined), { path: ['angle'], message: 'angle is for two vectors in the plane, without drop, and only with it has b another name' })
  .refine((w) => !w.angle || w.names.a !== (w.names.b ?? 'b'), { path: ['names'], message: 'a and b need different names' })
  .refine((w) => w.vector.length === 3 || w.onto.length === 1, { path: ['onto'], message: 'two vectors need three coordinates each' })
  .refine((w) => fits([w.vector], w), fitsIssue('vector'))
  .refine((w) => fits(w.onto, w), fitsIssue('onto'));

const fourier = z
  .strictObject({ type: z.literal('fourier'), values: z.array(z.number().min(-1000).max(1000)).min(2).max(16), terms: z.int().min(1).default(1), caption })
  .refine((w) => w.terms <= w.values.length, { path: ['terms'], message: 'at most as many terms as values' });

const cosine = z
  .strictObject({ type: z.literal('cosine'), term: z.int().min(0), size: z.int().min(2).max(16).default(8), value: z.number().min(-2).max(2).default(1), caption })
  .refine((w) => w.term < w.size, { path: ['term'], message: 'the terms are numbered from 0, so term must be below size' });

const matrix2 = z.tuple([pair, pair]);
const shift = z
  .strictObject({ type: z.literal('shift'), matrix: matrix2, lambda: entry.default(0), min: z.int().min(-10).max(10).default(-5), max: z.int().min(-10).max(10).default(5), story: story({ lambda: entry.optional() }), range, caption })
  .refine((w) => w.min < w.max, { path: ['max'], message: 'max must be above min' })
  .refine((w) => [w.lambda, ...(told(w, 'lambda') as number[])].every((n) => w.min <= n && n <= w.max), { path: ['lambda'], message: 'every lambda must lie between min and max' });

const count = z.int().min(0).max(30);
const stepsIssue = { path: ['story'], message: 'every k must be at most steps' };
const orbit = z
  .strictObject({ type: z.literal('orbit'), matrix: matrix2, matrices, third: z.number().positive().max(10).optional(), start: point, steps: count.min(1).default(10), degrees: z.int().min(0).max(359).optional(), fixedVectors: fixed, intro, story: story({ k: count.optional(), start: point.optional(), degrees: z.int().min(0).max(359).optional() }), range, caption })
  .refine((w) => [w.start, ...(told(w, 'start') as number[][])].every((v) => v.length === (w.third === undefined ? 2 : 3)), { path: ['start'], message: 'a start has two coordinates, or three with third' })
  .refine((w) => fits([w.start, ...(told(w, 'start') as number[][])], w), fitsIssue('start'))
  .refine((w) => w.third !== undefined || (w.degrees === undefined && told(w, 'degrees').length === 0), { path: ['degrees'], message: 'only a picture of space, with third, can be turned' })
  .refine((w) => w.third === undefined || w.matrices.length === 0, { path: ['matrices'], message: 'matrices does not go with third' })
  .refine((w) => (told(w, 'k') as number[]).every((k) => k <= w.steps), stepsIssue)
  .refine((w) => hasWayBack({ ...w, fixedMatrix: true }), { path: ['matrices'], message: 'matrices must also contain matrix, or the student could not choose it again' });

const amount = z.number().min(0).max(1_000_000);
const network = z
  .strictObject({ type: z.literal('network'), names: z.array(z.string().regex(/^[\p{L}\d]{1,2}$/u, 'one or two letters or digits')).min(2).max(8), matrix: z.array(z.array(z.number().min(0).max(1))).optional(), links: z.array(z.array(z.int().min(1).max(8)).min(1)).optional(), start: z.array(amount), steps: count.min(1).default(10), intro, story: story({ k: count.optional() }), caption })
  .refine((w) => (w.matrix === undefined) !== (w.links === undefined), { path: ['matrix'], message: 'give either matrix or links' })
  .refine((w) => new Set(w.names).size === w.names.length, { path: ['names'], message: 'two places cannot have the same name' })
  .refine((w) => w.start.length === w.names.length && w.start.some((n) => n > 0), { path: ['start'], message: 'one amount for each name, not all 0' })
  .refine((w) => !w.matrix || (w.matrix.length === w.names.length && w.matrix.every((row) => row.length === w.names.length) && w.names.every((_, j) => Math.abs((w.matrix ?? []).reduce((sum, row) => sum + (row[j] ?? 0), 0) - 1) < 1e-9)), { path: ['matrix'], message: 'one row and one column for each name, and each column adds to 1' })
  .refine((w) => !w.links || (w.links.length === w.names.length && w.links.every((to, j) => new Set(to).size === to.length && to.every((i) => i <= w.names.length && i !== j + 1))), { path: ['links'], message: 'one list of other places for each name, none twice' })
  .refine((w) => (told(w, 'k') as number[]).every((k) => k <= w.steps), stepsIssue);

const number = z.union([z.int().min(-1000).max(1000), z.string().regex(/^-?\d{1,3}\/[1-9]\d{0,2}$/, 'a whole number, or a fraction like "-1/3"')]);
const nonzero = number.refine((n) => !/^-?0+(\/|$)/.test(String(n)), 'not 0');
const rowNumber = z.int().min(1).max(6);
type RowStep = { swap?: [number, number] | undefined; scale?: [number, unknown] | undefined; add?: [number, unknown, number] | undefined };
const rows = z
  .strictObject({
    type: z.literal('rows'),
    matrix: z.array(z.array(number).min(2).max(8)).min(1).max(6),
    right: z.int().min(0).max(4).default(1),
    names: z.array(z.string().regex(/^[a-z][₀-₉]?$/, 'one lowercase letter, with or without a lowered digit')).optional(),
    intro,
    story: story({ swap: z.tuple([rowNumber, rowNumber]).optional(), scale: z.tuple([rowNumber, nonzero]).optional(), add: z.tuple([rowNumber, nonzero, rowNumber]).optional(), pivots: flag }),
    range,
    caption,
  })
  .refine((w) => w.matrix.every((row) => row.length === w.matrix[0]?.length && row.length > w.right), { path: ['matrix'], message: 'every row needs as many numbers, and more than right' })
  .refine((w) => w.right > 0 || w.intro !== undefined, { path: ['intro'], message: 'without a column right of the bar the rows are no equations, so the figure needs its own intro' })
  .refine((w) => !w.names || (w.right > 0 && w.names.length === (w.matrix[0]?.length ?? 0) - w.right), { path: ['names'], message: 'one name for each column left of the bar' })
  .refine((w) => w.story !== undefined || (w.matrix[0]?.length === 3 && w.right === 1 && w.matrix.length === 2), { path: ['story'], message: 'only a system of two equations in two unknowns can do without a story' })
  .refine((w) => w.matrix[0]?.length !== 3 || w.right !== 1 || w.matrix.length === 2, { path: ['matrix'], message: 'with two unknowns there are two equations' })
  .refine((w) => (w.story ?? []).every((step, i) => {
    const { swap, scale, add } = step as RowStep;
    const used = [...(swap ?? []), ...(scale ? [scale[0]] : []), ...(add ? [add[0], add[2]] : [])];
    return [swap, scale, add].filter(Boolean).length <= (i === 0 ? 0 : 1) && used.every((row) => row <= w.matrix.length) && swap?.[0] !== (swap?.[1] ?? 0) && add?.[0] !== (add?.[2] ?? 0);
  }), { path: ['story'], message: 'the first step has no operation, each other step at most one, with two different rows that exist' })
  .refine((w) => {
    let now: Rows = w.matrix.map((row) => row.map(readFraction));
    return (w.story ?? []).every((step) => {
      const { swap, scale, add } = step as RowStep;
      now = operate(now, { swap, scale: scale && [scale[0], readFraction(scale[1] as string)], add: add && [add[0], readFraction(add[1] as string), add[2]] });
      return now.flat(2).every((n) => Math.abs(n) < 1_000_000);
    });
  }, { path: ['story'], message: 'the fractions become too long to show exactly' });

const objectName = z.string().regex(/^[A-Za-z]{1,2}[₀-₉]?$/, 'one or two letters, with or without a lowered digit');
const point3 = z.tuple([entry, entry, entry]);
const equation = z.tuple([entry, entry, entry, entry]).refine(([a, b, c]) => a !== 0 || b !== 0 || c !== 0, 'a plane needs x, y or z');
const turn = z.int().min(0).max(359);
const isTurnedOver = (from: readonly number[], to: readonly number[]) => {
  const [p, q] = [from.slice(0, 3), to.slice(0, 3)];
  return dot(p, q) <= (1e-9 - 1) * Math.hypot(...p) * Math.hypot(...q);
};
const space = z
  .strictObject({
    type: z.literal('space'),
    vectors: z.array(z.strictObject({ name: objectName, at: point3 })).max(5).default([]),
    sum: objectName.optional(),
    weights: z.array(entry).optional(),
    planes: z.array(z.strictObject({ name: objectName, equation })).max(3).default([]),
    hideSpan: fixed,
    degrees: turn.default(330),
    intro,
    story: story({ show: z.array(objectName).optional(), weights: z.array(entry).optional(), equations: z.array(equation).optional(), degrees: turn.optional(), at: z.array(point3).optional(), span: z.array(objectName).optional(), complement: z.boolean().optional() }),
    range,
    caption,
  })
  .refine((w) => {
    let [span, show, complement] = ['', w.vectors.map(({ name }) => name).join(), false];
    return (w.story ?? []).every((step) => {
      const [nextSpan, nextShow] = [step.span?.join() ?? span, step.show?.join() ?? show];
      const isStill = !complement || (nextSpan || nextShow) === (span || show);
      [span, show, complement] = [nextSpan, nextShow, step.complement ?? complement];
      return isStill;
    });
  }, { path: ['story'], message: 'what is spanned cannot change while complement is shown, nor in the step where it goes; name span to show more vectors' })
  .refine((w) => w.vectors.length > 0 !== w.planes.length > 0, { path: ['vectors'], message: 'give either vectors or planes' })
  .refine((w) => new Set([...w.vectors, ...w.planes].map(({ name }) => name)).size === w.vectors.length + w.planes.length, { path: ['vectors'], message: 'two objects cannot have the same name' })
  .refine((w) => fits(w.vectors.map(({ at }) => at), w), fitsIssue('vectors'))
  .refine((w) => (w.sum === undefined ? w.weights === undefined && told(w, 'weights').length === 0 : [...(w.weights ? [w.weights] : []), ...(told(w, 'weights') as number[][])].every((one) => one.length === w.vectors.length)), { path: ['weights'], message: 'weights goes with sum, one for each vector' })
  .refine((w) => (told(w, 'show') as string[][]).flat().every((name) => [...w.vectors, ...w.planes].some((one) => one.name === name)), { path: ['story'], message: 'show can only name what the figure has' })
  .refine((w) => (told(w, 'at') as number[][][]).every((all) => w.vectors.length > 0 && all.length === w.vectors.length && fits(all, w)), { path: ['story'], message: 'at has one point for each vector, and each fits in the picture' })
  .refine((w) => (told(w, 'span') as string[][]).flat().every((name) => w.vectors.some((one) => one.name === name)) && (w.vectors.length > 0 || told(w, 'complement').length === 0), { path: ['story'], message: 'span and complement go with the vectors of the figure' })
  .refine((w) => (told(w, 'equations') as unknown[][]).every((all) => all.length === w.planes.length), { path: ['story'], message: 'one equation for each plane' })
  .refine((w) => [w.planes.map((one) => one.equation), ...(told(w, 'equations') as (typeof w.planes)[number]['equation'][][])].every((all, i, every) => i === 0 || all.every((to, j) => !isTurnedOver(every[i - 1]?.[j] ?? to, to))), { path: ['story'], message: 'a plane cannot get the opposite numbers for x, y and z: halfway it would have none' })
  .refine((w) => {
    let [show, weights] = [[...w.vectors.map(({ name }) => name)], w.weights ?? []];
    return (w.story ?? [{ show, weights }]).every((step) => {
      [show, weights] = [step.show ?? show, step.weights ?? weights];
      return w.vectors.every(({ name }, i) => show.includes(name) || (weights[i] ?? 0) === 0);
    });
  }, { path: ['story'], message: 'a vector that is not shown needs the weight 0' });

const moveRow = z.tuple([entry, entry, entry]);
const move = z.tuple([moveRow, moveRow]);
const pose = z.strictObject({ type: z.literal('pose'), move: move.default([[1, 0, 0], [0, 1, 0]]), intro, story: story({ move: move.optional() }), range, caption });

const KINDS = ['centers', 'line', 'degrees'] as const;
const angle = z.int().min(0).max(180);
const centers = z.array(pair).min(2).max(3);
const data = z
  .strictObject({ type: z.literal('data'), points: z.array(pair).min(2).max(12), centers: centers.optional(), line: pair.optional(), degrees: angle.optional(), intro, story: story({ centers: centers.optional(), join: flag, line: pair.optional(), degrees: angle.optional(), drop: flag }), range, caption })
  .refine((w) => KINDS.filter((kind) => w[kind] !== undefined).length === 1, { path: ['points'], message: 'give one of centers, line and degrees' })
  .refine((w) => {
    const allowed = ['say', ...KINDS.filter((kind) => w[kind] !== undefined), ...(w.centers ? ['join'] : w.degrees === undefined ? [] : ['drop'])];
    return (w.story ?? []).every((step) => Object.keys(step).every((key) => allowed.includes(key)));
  }, { path: ['story'], message: 'a step names what the figure has: centers and join, line, or degrees and drop' })
  .refine((w) => (told(w, 'centers') as Pair[][]).every((all) => all.length === w.centers?.length), { path: ['story'], message: 'as many centers in every step' })
  .refine((w) => fits([...w.points, ...(w.centers ?? []), ...(told(w, 'centers') as Pair[][]).flat()], w), fitsIssue('points'))
  .refine((w) => w.degrees === undefined || [0, 1].every((i) => Math.abs(w.points.reduce((sum, p) => sum + (p[i] ?? 0), 0)) < 1e-9), { path: ['points'], message: 'with degrees the points are demeaned: each coordinate adds to 0' })
  .refine((w) => w.degrees === undefined || w.points.flat().some((n) => n !== 0), { path: ['points'], message: 'with degrees the points must not all be (0, 0)' });

const unitVectors = z.array(z.array(entry).min(2).max(5)).min(1).max(5);
const isOrthonormal = (all: readonly (readonly number[])[]) => all.every((u) => u.length === all[0]?.length) && all.every((u, i) => all.slice(0, i + 1).every((v, j) => Math.abs(dot(u, v) - (i === j ? 1 : 0)) < 1e-6));
const rankOf = z
  .strictObject({ type: z.literal('rank'), values: z.array(z.number().min(0.1).max(999)).min(1).max(5), left: unitVectors, right: unitVectors, intro, story: story({ k: count.optional() }), caption })
  .refine((w) => (w.values[0] ?? 0) >= 1, { path: ['values'], message: 'the largest singular value is at least 1, or the cells would all show 0' })
  .refine((w) => w.values.every((s, i) => s <= (w.values[i - 1] ?? s)), { path: ['values'], message: 'the singular values go from the largest to the smallest' })
  .refine((w) => [w.left, w.right].every((all) => all.length === w.values.length && isOrthonormal(all)), { path: ['left'], message: 'left and right have one vector for each value, each 1 long and orthogonal to the others' })
  .refine((w) => (told(w, 'k') as number[]).every((k) => k <= w.values.length), { path: ['story'], message: 'every k must be at most the number of values' });

const model = z.enum(['rgb', 'ycbcr']);
const colour = z
  .strictObject({ type: z.literal('colour'), models: z.array(model).min(1).max(2).default(['rgb']), at: z.tuple([z.number().min(-127.5).max(255), z.number().min(-127.5).max(255), z.number().min(-127.5).max(255)]), intro, caption })
  .refine((w) => new Set(w.models).size === w.models.length, { path: ['models'], message: 'name a model once' })
  .refine((w) => (w.models[0] === 'rgb' ? w.at.every((n) => n >= 0) : w.at[0] >= 0 && Math.max(w.at[1], w.at[2]) <= 127.5), { path: ['at'], message: 'the coordinates in the first model: R, G and B from 0 to 255, or Y from 0 to 255 and Cb and Cr from -127.5 to 127.5' });

const steps = z.object({ type: z.literal('steps'), steps: z.array(z.string().min(1).max(2000)).min(1).max(30), caption });

/** The widget registry (README §5.2): each type's parameters, validated before anything renders. */
export const widgetSchema = z.discriminatedUnion('type', [graph, surface, tangent, area, matrix, eigen, combination, transform, projection, fourier, singular, cosine, shift, orbit, network, rows, space, pose, colour, data, rankOf, steps]);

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
export type ShiftWidget = Extract<Widget, { type: 'shift' }>;
export type OrbitWidget = Extract<Widget, { type: 'orbit' }>;
export type NetworkWidget = Extract<Widget, { type: 'network' }>;
export type RowsWidget = Extract<Widget, { type: 'rows' }>;
export type SpaceWidget = Extract<Widget, { type: 'space' }>;
export type ColourWidget = Extract<Widget, { type: 'colour' }>;
export type PoseWidget = Extract<Widget, { type: 'pose' }>;
export type DataWidget = Extract<Widget, { type: 'data' }>;
export type RankWidget = Extract<Widget, { type: 'rank' }>;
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
