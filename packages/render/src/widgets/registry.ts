import { z } from 'zod';
import { compile } from '../expr.js';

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

const graph = z
  .object({
    type: z.literal('graph'),
    fn: z.string().min(1),
    xMin: z.number().default(-5),
    xMax: z.number().default(5),
    sliders: z.array(slider).max(4).optional(),
    caption,
  })
  .refine((w) => w.xMin < w.xMax, { path: ['xMax'], message: 'xMax must be above xMin' })
  .superRefine(formula((w) => ['x', ...(w.sliders ?? []).map((s) => s.name)]));

const surface = z
  .object({ type: z.literal('surface'), fn: z.string().min(1), range: z.number().positive().max(100).default(3), caption })
  .superRefine(formula(() => ['x', 'y']));

const steps = z.object({ type: z.literal('steps'), steps: z.array(z.string().min(1).max(2000)).min(1).max(30), caption });

/** The widget registry (README §5.2): each type's parameters, validated before anything renders. */
export const widgetSchema = z.discriminatedUnion('type', [graph, surface, steps]);

export type Widget = z.infer<typeof widgetSchema>;
export type GraphWidget = Extract<Widget, { type: 'graph' }>;
export type SurfaceWidget = Extract<Widget, { type: 'surface' }>;
export type StepsWidget = Extract<Widget, { type: 'steps' }>;

/** A widget the registry accepts, or the reasons it does not (shown to authors in the CMS preview). */
export function parseWidget(raw: unknown): { ok: true; widget: Widget } | { ok: false; errors: string[] } {
  const result = widgetSchema.safeParse(raw);
  return result.success
    ? { ok: true, widget: result.data }
    : { ok: false, errors: result.error.issues.map((i) => `${i.path.join('.') || 'widget'}: ${i.message}`) };
}
