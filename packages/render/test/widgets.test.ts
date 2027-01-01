import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createElement, type ComponentType, type ReactElement } from 'react';
import { describe, expect, it } from 'vitest';
import { compile } from '../src/expr.js';
import { splitBody } from '../src/split-body.js';
import { renderMarkdown } from '../src/markdown.js';
import { formatNumber, sayNumber, type RenderLocale } from '../src/messages.js';
import Area from '../src/widgets/area.js';
import Graph from '../src/widgets/graph.js';
import Combination from '../src/widgets/combination.js';
import Cosine from '../src/widgets/cosine.js';
import Eigen from '../src/widgets/eigen.js';
import Fourier from '../src/widgets/fourier.js';
import Matrix from '../src/widgets/matrix.js';
import Projection from '../src/widgets/projection.js';
import Singular from '../src/widgets/singular.js';
import Tangent from '../src/widgets/tangent.js';
import { applyMatrix, arrowShape, axisAt, axisNumbers, compileSecant, determinant, markPlaces, matrixView, midpointSum, plotPath, plotPaths, sliderStops, slopeAt, surfaceLines, tellsEnds } from '../src/widgets/compute.js';
import { describeArea, describeMatrix, describeSecant, describeTangent, describeValues } from '../src/widgets/describe.js';
import { curveNames, parseWidget, widgetKey } from '../src/widgets/registry.js';

// The student app's own renderer, so that this package needs no further dependency.
const { renderToStaticMarkup } = createRequire(new URL('../../../apps/web/package.json', import.meta.url))('react-dom/server') as { renderToStaticMarkup: (element: ReactElement) => string };
const COMPONENTS = { area: Area, graph: Graph, matrix: Matrix, tangent: Tangent, eigen: Eigen, combination: Combination, transform: Matrix, projection: Projection, fourier: Fourier, singular: Singular, cosine: Cosine } as Record<string, ComponentType<{ widget: unknown; locale: RenderLocale }>>;
const show = (raw: { type: string } & Record<string, unknown>, locale: RenderLocale = 'en') => {
  const parsed = parseWidget(raw);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed));
  const html = renderToStaticMarkup(createElement(COMPONENTS[raw.type] as (typeof COMPONENTS)[string], { widget: parsed.widget, locale }));
  // A screen reader hears the label of a picture and not the text in it.
  const text = html.replace(/<svg[^]*?<\/svg>/g, '');
  const heard = text.replace(/<span aria-hidden="true"[^>]*>[^<]*<\/span>/g, '');
  return {
    html,
    seen: text.replace(/<(span|p) class="qm-widget-said">[^<]*<\/\1>/g, '').replace(/<[^>]*>/g, ''),
    heard: heard.replace(/<[^>]*>/g, ''),
    label: / role="img" aria-label="([^"]*)"/.exec(html)?.[1] ?? '',
    values: [...html.matchAll(/ aria-valuetext="([^"]*)"/g)].map((v) => v[1]),
    announced: /<output[^>]*>([\s\S]*?)<\/output>/.exec(heard)?.[1]?.replace(/<[^>]*>/g, '') ?? '',
  };
};

describe('parseWidget', () => {
  it('accepts each registered type and fills defaults', () => {
    expect(parseWidget({ type: 'graph', fn: 'a*x^2', sliders: [{ name: 'a', min: -2, max: 2 }] })).toMatchObject({ ok: true, widget: { xMin: -5, xMax: 5 } });
    expect(parseWidget({ type: 'surface', fn: 'sin(x)*cos(y)' })).toMatchObject({ ok: true, widget: { range: 3 } });
    expect(parseWidget({ type: 'tangent', fn: 'x^2', at: 1 })).toMatchObject({ ok: true, widget: { xMin: -5, xMax: 5, at: 1 } });
    expect(parseWidget({ type: 'area', fn: 'x^2', from: 0, to: 2 })).toMatchObject({ ok: true, widget: { xMin: -5, xMax: 5, rectangles: 4 } });
    expect(parseWidget({ type: 'matrix', matrix: [[2, 1], [0, 1]] })).toMatchObject({ ok: true, widget: { vectors: [] } });
    expect(parseWidget({ type: 'steps', steps: ['$a$', '$b$'] }).ok).toBe(true);
  });

  it('takes a tangent with h on either side, up to the width of the graph, and leaves one without h alone', () => {
    for (const h of [0.5, -10, 10]) expect(parseWidget({ type: 'tangent', fn: 'x', h })).toMatchObject({ ok: true, widget: { h } });
    expect(parseWidget({ type: 'tangent', fn: 'x', xMin: 0.1, xMax: 0.3, h: 0.2 }).ok).toBe(true);
    expect(parseWidget({ type: 'tangent', fn: 'x' })).toEqual({ ok: true, widget: { type: 'tangent', fn: 'x', xMin: -5, xMax: 5 } });
  });

  it('takes h only with a formula that the secant can be worked out for', () => {
    const longest = ` x${'+1'.repeat(95)}`;
    expect(parseWidget({ type: 'tangent', fn: longest, h: 1 }).ok).toBe(true);
    expect(compileSecant(longest)(0, 1, -5, 5)).toMatchObject({ slope: 1 });
    expect(parseWidget({ type: 'tangent', fn: ` ${longest}`, h: 1 })).toEqual({ ok: false, errors: ['fn: at most 192 characters together with h'] });
    expect(parseWidget({ type: 'tangent', fn: ` ${longest}` }).ok).toBe(true);
  });

  it.each([
    [{ type: 'script', src: 'x.js' }, 'type'],
    [{ type: 'tangent', fn: 'x', h: 0 }, 'h: h must be a number other than 0'],
    [{ type: 'tangent', fn: 'x', h: '1' }, 'h: '],
    [{ type: 'tangent', fn: 'x', h: null }, 'h: '],
    [{ type: 'tangent', fn: 'x', h: 10.1 }, 'h: h must be a number other than 0, no larger than the width'],
    [{ type: 'tangent', fn: 'x', h: -10.1 }, 'h: h must be'],
    [{ type: 'graph', fn: 'y*x' }, 'fn: unknown name y'],
    [{ type: 'graph', fn: 'b*x', sliders: [{ name: 'a', min: 0, max: 1 }] }, 'fn: unknown name b'],
    [{ type: 'graph', fn: 'x', xMin: 2, xMax: 1 }, 'xMax'],
    [{ type: 'graph', fn: 'x', sliders: [{ name: 'x', min: 0, max: 1 }] }, 'sliders.0.name'],
    [{ type: 'graph', fn: 'x', curves: [{ fn: 'x^2' }, { fn: '2*z' }] }, 'curves.1.fn: unknown name z in "2*z"'],
    [{ type: 'graph', fn: 'x', curves: [{ label: 'g' }] }, 'curves.0.fn'],
    [{ type: 'graph', fn: 'x', curves: [1, 2, 3, 4].map((n) => ({ fn: `${n}*x` })) }, 'curves: at most 3 curves besides fn'],
    [{ type: 'graph', fn: 'x', curves: [{ fn: 'x^2', label: '$x^2$' }] }, 'curves.0.label: a label is plain text'],
    [{ type: 'graph', fn: 'x', curves: [{ fn: 'x^2', label: ' ' }] }, 'curves.0.label'],
    [{ type: 'graph', fn: 'x', curves: [{ fn: 'x^2', label: '\u200b' }] }, 'curves.0.label'],
    [{ type: 'graph', fn: 'x', curves: [{ fn: 'x^2', label: 'x' }] }, 'curves.0.label: another curve is also called "x"'],
    [{ type: 'graph', fn: 'x', at: 6 }, 'at: at must be between'],
    [{ type: 'surface', fn: 'x*t' }, 'fn'],
    [{ type: 'tangent', fn: 'a*x' }, 'fn: unknown name a'],
    [{ type: 'tangent', fn: 'x', xMin: 0, xMax: 2, at: 3 }, 'at: at must be between'],
    [{ type: 'tangent', fn: 'x', xMin: 2, xMax: 2 }, 'xMax'],
    [{ type: 'area', fn: 'alert(1)' }, 'fn: unknown name alert'],
    [{ type: 'area', fn: 'x', from: 2, to: 1 }, 'to: from must be below to'],
    [{ type: 'area', fn: 'x', from: -6 }, 'to'],
    [{ type: 'area', fn: 'x', rectangles: 0 }, 'rectangles'],
    [{ type: 'area', fn: 'x', rectangles: 101 }, 'rectangles'],
    [{ type: 'area', fn: 'x', rectangles: 2.5 }, 'rectangles'],
    [{ type: 'eigen', matrix: [[1, 2], [2, 1]], vector: [6, 0] }, 'vector'],
    [{ type: 'eigen', matrix: [[1, 2], [2, 1]], fixedMatrx: true }, 'widget'],
    [{ type: 'eigen', matrix: [[1, 2], [2, 1]], range: 2.5 }, 'range'],
    [{ type: 'eigen', matrix: [[1, 2], [2, 1]], matrices: Array(9).fill([[1, 0], [0, 1]]) }, 'matrices'],
    [{ type: 'eigen', matrix: [[1, 2], [2, 1]], matrices: [[[11, 0], [0, 1]]] }, 'matrices.0.0.0'],
    [{ type: 'eigen', matrix: [[1, 2], [2, Infinity]] }, 'matrix.1.1'],
    ...['eigen', 'transform', 'singular'].map((type): [unknown, string] => [{ type, matrix: [[1, 2], [2, 1]], matrices: [[[2, 1], [0, 2]]], fixedMatrix: true }, 'matrices: with fixedMatrix']),
    [{ type: 'eigen', matrix: [[1, 2], [2, 1]], power: true, fixedVectors: true }, 'power'],
    [{ type: 'graph', fn: 'x', yMin: 1 }, 'yMax'],
    [{ type: 'graph', fn: 'x', yMin: 1, yMax: 1 }, 'yMax'],
    [{ type: 'cosine', term: 8 }, 'term'],
    [{ type: 'combination', vectors: [[1, 2], [2, 1]], weightNames: ['c', '$'] }, 'weightNames.1'],
    [{ type: 'projection', vector: [1, 2], onto: [[2, 1]], names: { p: 'b̂' } }, 'names.a'],
    [{ type: 'combination', vectors: [[1, 2]] }, 'vectors'],
    [{ type: 'combination', vectors: [[1, 2], [3, 1]], range: 2 }, 'vectors'],
    [{ type: 'combination', vectors: [[1, 2], [3, 1]], weights: [1] }, 'weights'],
    [{ type: 'transform', matrix: [[1, 0], [0, 1]], range: 0 }, 'range'],
    [{ type: 'transform', matrix: [[1, 0], [0, 1]], vectors: [[1, 7]] }, 'vectors'],
    [{ type: 'projection', vector: [1, 2] }, 'onto'],
    [{ type: 'projection', vector: [1, 2], onto: [[1, 2, 3]] }, 'onto'],
    [{ type: 'projection', vector: [1, 2], onto: [[1, 2], [0, 1]] }, 'onto'],
    [{ type: 'projection', vector: [1, 2, 8], onto: [[1, 2, 3]] }, 'vector'],
    [{ type: 'fourier', values: [1] }, 'values'],
    [{ type: 'fourier', values: [1, 2], terms: 3 }, 'terms'],
    [{ type: 'graph', fn: 'x', intro: { en: 'Only English' } }, 'intro.sv'],
    [{ type: 'matrix' }, 'matrix'],
    [{ type: 'matrix', matrix: [[1, 2, 3], [0, 1]] }, 'matrix.0'],
    [{ type: 'matrix', matrix: [[1, '2'], [0, 1]] }, 'matrix.0.1'],
    [{ type: 'matrix', matrix: [[1, 0], [0, 11]] }, 'matrix.1.1'],
    [{ type: 'matrix', matrix: [[1, 0], [0, 1]], vectors: [[1]] }, 'vectors.0'],
    [{ type: 'matrix', matrix: [[1, 0], [0, 1]], vectors: [[1, 1], [1, 1], [1, 1], [1, 1], [1, 1]] }, 'vectors'],
    [{ type: 'steps', steps: [] }, 'steps'],
    [null, 'widget'],
  ])('refuses %j with a reason', (raw, reason) => {
    const result = parseWidget(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.join('\n')).toContain(reason);
  });
});

describe('plotPath', () => {
  it('draws a continuous curve inside the box', () => {
    const { d, yMin, yMax } = plotPath(compile('x^2', ['x']), -2, 2, {});
    expect(d.startsWith('M')).toBe(true);
    expect(d.match(/M/g)).toHaveLength(1);
    expect(yMin).toBeCloseTo(0, 1);
    expect(yMax).toBeGreaterThan(3);
  });

  it('breaks the path at an asymptote and at undefined points', () => {
    expect(plotPath(compile('1/x', ['x']), -1, 1, {}).d.split('M').length).toBeGreaterThan(2);
    expect(plotPath(compile('sqrt(x)', ['x']), -1, 1, {}).d.match(/M/g)).toHaveLength(1);
  });

  it('copes with a constant and with a function defined nowhere', () => {
    expect(plotPath(compile('3', []), 0, 1, {})).toMatchObject({ yMin: 2, yMax: 4 });
    expect(plotPath(compile('sqrt(-1)', []), 0, 1, {}).d).toBe('');
  });

  it('shows a tame curve to its ends, still cuts off an asymptote, and makes room for asked values', () => {
    expect(plotPath(compile('x^2', ['x']), 0, 3, {})).toMatchObject({ yMin: 0, yMax: 9 });
    expect(plotPath(compile('1/x', ['x']), 0, 1, {}).yMax).toBeLessThan(100);
    expect(plotPath(compile('x^2+5', ['x']), 0, 1, {}, [0])).toMatchObject({ yMin: 0, yMax: 6 });
  });

  it('keeps a wanted point in the box, and ignores one without a value', () => {
    expect(plotPath(compile('1/x', ['x']), -5, 5, {}, [10]).sy(10)).toBe(0);
    expect(plotPath(compile('exp(3*x)', ['x']), -5, 5, {}, [Math.exp(15)]).sy(Math.exp(15))).toBe(0);
    expect(plotPath(compile('x', ['x']), 0, 1, {}, [NaN, Infinity])).toMatchObject({ yMin: 0, yMax: 1 });
  });

  it.each([
    ['atan(1/(x-0.01))', 2],
    ['1/(x-0.01)', 2],
    ['floor(x/5)', 3],
    ['(x+abs(x))^0.1', 1],
    ['tanh(1000*(x-0.01))', 1],
    ['(x-0.01)/sqrt((x-0.01)^2+0.000001)', 1],
    ['exp(3*x)', 1],
  ])('draws %s in %d pieces', (fn, pieces) => expect(plotPath(compile(fn, ['x']), -5, 5, {}).d.match(/M/g)).toHaveLength(pieces));

  it.each([
    ['(x+abs(x))^0.04', -5, 5, 1],
    ['atan(ln(x))', 0, 5, 1],
    ['1/ln(x)', 0, 0.5, 1],
    ['1/(1-ln(x))', 0, 1, 1],
    ['1/ln(abs(x))', -0.5, 0.5, 1],
    ['(x+abs(x))^0.04+floor(x/5)', -4, 4, 2],
  ])('draws the very slow %s on [%d, %d] in %d pieces', (fn, from, to, pieces) =>
    expect(plotPath(compile(fn, ['x']), from, to, {}).d.match(/M/g)).toHaveLength(pieces),
  );

  it.each([10, 20, 50, 100, 150])('draws floor(x) on ±%d as flat steps, each as wide as it is', (end) => {
    const { d, sx } = plotPath(compile('floor(x)', ['x']), -end, end, {});
    const steps = d.split('M').slice(1).map((step) => step.split('L').map((p) => p.split(' ').map(Number)));
    expect(steps).toHaveLength(2 * end + 1);
    steps.forEach((step, i) => {
      expect(new Set(step.map(([, y]) => y)).size).toBe(1);
      expect(step[0]?.[0]).toBeCloseTo(sx(i - end), 0);
      expect(step.at(-1)?.[0]).toBeCloseTo(sx(Math.min(i + 1 - end, end)), 0);
    });
  });

  it('draws no line across two jumps between the same samples', () => {
    const { d } = plotPath(compile('floor(20*sin(x))', ['x']), -10, 10, {});
    for (const piece of d.split('M').slice(1)) expect(new Set(piece.split('L').map((p) => p.split(' ')[1])).size).toBe(1);
  });

  it.each([
    ['ln(abs(x-0.013))', 2],
    ['ln(abs(x+3.2071))', 2],
    ['ln(abs(x^2-2))', 3],
    ['100*x+ln(abs(x-0.013))', 1],
    ['0.001*ln(abs(x-0.013))+x', 1],
  ])('draws %s alone in %d branches that follow a pole you can see', (fn, count) => {
    const { d } = plotPath(compile(fn, ['x']), -5, 5, {});
    const pieces = d.split('M').slice(1).map((piece) => piece.split('L').map((p) => Number(p.split(' ')[1])));
    expect(pieces).toHaveLength(count);
    for (const y of pieces.flatMap((ys) => [ys[0] ?? NaN, ys.at(-1) ?? NaN]).slice(1, -1)) expect(y).toBeGreaterThan(360);
  });

  // Recorded before poles were looked for in a graph with one curve.
  it.each([
    ['1/x', '5ba658df4d03a089'],
    ['1/(x-0.01)', '02c9a3ccd3a08bdf'],
    ['tan(x)', 'dd067f0793974d1e'],
    ['floor(x)', '0b9fc7edd48f933f'],
    ['abs(x-0.01)^0.04', '760407011fd2fc0d'],
    ['1/((x-0.25)^2+0.001)', 'eff9e22b7aed62d8'],
    ['x^3-3*x', '5cf1cf3198812d97'],
  ])('draws %s alone exactly as before', (fn, hash) => {
    const { d, yMin, yMax } = plotPath(compile(fn, ['x']), -5, 5, {});
    expect(createHash('sha256').update(`${yMin} ${yMax} ${d}`).digest('hex').slice(0, 16)).toBe(hash);
  });

  it('applies slider parameters', () => {
    expect(plotPath(compile('a*x', ['x', 'a']), 0, 1, { a: 5 }).yMax).toBeCloseTo(5, 0);
  });
});

describe('plotPaths', () => {
  const plot = (fns: string[], xMin = -5, xMax = 5, params = {}) => plotPaths(fns.map((fn) => compile(fn, ['x', ...Object.keys(params)])), xMin, xMax, params);
  /** How much of the height the bounded curve gets. */
  const share = ({ yMin, yMax }: { yMin: number; yMax: number }, height: number) => height / (yMax - yMin);

  it('draws a single curve as it did before there were more', () => {
    expect(plot(['x'], 0, 1).paths[0]).toMatch(/^M0\.0 360\.0L2\.0 358\.8L.*L598\.0 1\.2L600\.0 0\.0$/);
    // Clipped at the 7th value from each end; the last sample before the pole is y = 15, at 180 - 15 * 42.
    const { paths: [d], yMin, yMax } = plot(['1/x']);
    expect([yMin, yMax]).toEqual([expect.closeTo(-30 / 7, 10), expect.closeTo(30 / 7, 10)]);
    expect(d?.split('M').slice(1).map((piece) => [piece.split('L')[0], piece.split('L').at(-1)])).toEqual([['0.0 188.4', '296.0 810.0'], ['304.0 -450.0', '600.0 171.6']]);
  });

  it('puts all curves in one range, and applies each slider to all of them', () => {
    expect(plot(['x^2', '-x', '20'])).toMatchObject({ yMin: -5, yMax: 25 });
    expect(plot(['a*x', 'a+x'], 0, 1, { a: 3 })).toMatchObject({ yMin: 0, yMax: 4 });
    expect(plot(['a*x', 'a+x'], 0, 1, { a: 7 })).toMatchObject({ yMin: 0, yMax: 8 });
  });

  it.each(['1/x', '1/x^2', 'tan(x)', '1/(x-1.01)^4', 'exp(5*x)', '-exp(3*x)'])('does not let %s flatten a sine, in either order', (fn) => {
    expect(share(plot(['sin(x)', fn]), 2)).toBeGreaterThan(0.19);
    const { paths: [first, second], ...range } = plot(['sin(x)', fn]);
    expect(plot([fn, 'sin(x)'])).toMatchObject({ paths: [second, first], yMin: range.yMin, yMax: range.yMax });
  });

  it('breaks the curve with the asymptote and not the one beside it', () => {
    const { paths } = plot(['sin(x)', '1/x']);
    expect(paths.map((d) => d.match(/M/g)?.length)).toEqual([1, 2]);
  });

  it('cuts nothing off when little would be left of the higher curve, or when the other is a constant', () => {
    expect(plot(['2+0.001*x', 'sin(x)']).yMin).toBeCloseTo(-1, 2);
    expect(plot(['0', 'x^2'])).toMatchObject({ yMin: 0, yMax: 25 });
  });

  it.each([
    [['sin(x)', '1/x', '-1/x^2'], 2, 5],
    [['sin(x)', 'exp(3*x)', 'exp(5*x)', 'exp(7*x)'], 2, 5],
    [['1/x', '-1/x^2', '2/x^3'], 0.0103, 157],
  ])('keeps a fifth of the height for the flattest of %j', (fns, height, end) => expect(share(plot(fns, -end, end), height)).toBeGreaterThan(0.19));

  it.each([
    [['exp(-x^2)', '0.001*x'], 10, 1],
    [['exp(-x^2/2)/sqrt(2*pi)', 'exp(-(x/0.05)^2/2)/(0.05*sqrt(2*pi))'], 5, 7.97],
    [['exp(-x^2)', 'exp(-(x/0.03)^2)'], 5, 1],
  ])('never cuts off the top of a bounded curve: %j', (fns, end, top) => expect(plot(fns, -end, end).yMax).toBeGreaterThan(0.99 * top));

  /** The y of the first and last point of each piece, in SVG units: the picture goes from 0 to 360. */
  const ends = (d = '') => d.split('M').slice(1).map((piece) => piece.split('L').map((p) => Number(p.split(' ')[1]))).map((ys) => [ys[0] ?? NaN, ys.at(-1) ?? NaN]);

  it.each([
    ['1/(x-0.25)^2', '1000*x', ['up', 'up']],
    ['-1/(x-0.25)^2', '1000*x', ['down', 'down']],
    ['1/abs(x-0.25)', '100*x', ['up', 'up']],
    ['1/x^2', '1000*x', ['up', 'up']],
    ['1/(x-0.25)', '100*x', ['down', 'up']],
    ['1/(x-0.25)', '100000*x', ['down', 'up']],
    ['1/(x-0.26)', '100*x', ['down', 'up']],
    ['-1/x', '100*x', ['up', 'down']],
    ['1/(x-0.26)^3', '1000*x', ['down', 'up']],
    ['tan(x)', '1/cos(x)^2', ['up', 'down', 'up', 'down', 'up', 'down', 'up', 'down']],
    ['1/cos(x)^2', 'tan(x)', ['up', 'up', 'up', 'up', 'up', 'up', 'up', 'up']],
    ['tan(x)', '100*x', ['up', 'down', 'up', 'down', 'up', 'down', 'up', 'down']],
    ['ln(abs(x^2-2))', 'x', ['down', 'down', 'down', 'down']],
    ['ln(abs(cos(x)))', '-tan(x)', ['down', 'down', 'down', 'down', 'down', 'down', 'down', 'down']],
  ])('follows %s out of the picture on both sides of each pole beside %s', (fn, other, ways) => {
    const pieces = ends(plot([fn, other]).paths[0]);
    // All ends but the first and the last, which lie at the ends of the graph.
    const atPoles = pieces.flat().slice(1, -1);
    expect(atPoles.map((y) => (y < 0 ? 'up' : y > 360 ? 'down' : `ends at ${y}`))).toEqual(ways);
  });

  it.each([
    ['floor(x/5)', 3],
    ['atan(1/x)', 2],
    ['atan(1/(x-0.01))', 2],
    ['abs(x)/x', 2],
    ['x+abs(x-0.01)/(x-0.01)', 2],
  ])('ends %s at its jumps, inside the picture', (fn, count) => {
    const pieces = ends(plot([fn, '10*x']).paths[0]);
    expect(pieces).toHaveLength(count);
    for (const y of pieces.flat()) expect(Math.abs(y - 180)).toBeLessThan(25);
  });

  it.each(['tanh(1000*(x-0.01))', 'sin(50*x)', '(x+abs(x))^0.04', 'abs(x-0.01)', 'abs(x-0.01)^0.04', 'exp(3*x)', '1/((x-0.25)^2+0.000001)', 'x^3'])('draws %s without a gap beside another curve', (fn) =>
    expect(plot([fn, '100*x']).paths[0]?.match(/M/g)).toHaveLength(1),
  );

  // Often a sample lies on the pole, and rounding can make its value a number such as 2e15.
  it.each([
    ['1/(x-c)+2', '2'],
    ['1/(x-c)', '-1/(x-c)^2'],
    ['1/(x-c)^2', '1'],
    ['tan(x-c)', '1/cos(x-c)^2'],
    ['ln(abs(x-c))', '1/(x-c)'],
    ['1/(x-c)', '-1/(x-c)^2', '2/(x-c)^3'],
  ])('gives %s with %s the same range wherever the pole falls between the samples', (...fns) => {
    for (const [from, to] of [[-5, 5], [-2, 4]] as const) {
      for (let c = -1.9; c < 3.95; c += 0.1) {
        const at = (pole: number) => plot(fns.map((fn) => fn.replaceAll('c)', `(${pole.toFixed(4)}))`)), from, to);
        const [on, beside] = [at(c), at(c + 0.0137)];
        const ratio = (on.yMax - on.yMin) / (beside.yMax - beside.yMin);
        expect(ratio, `c = ${c.toFixed(1)}`).toBeGreaterThan(1 / 3);
        expect(ratio, `c = ${c.toFixed(1)}`).toBeLessThan(3);
        for (const y of on.paths.flatMap((d) => ends(d).flat().slice(1, -1))) expect(Math.abs(y - 180), `c = ${c.toFixed(1)}`).toBeGreaterThan(180);
      }
    }
  });

  // [formula, the one beside it, xMin, xMax, the height of the flattest curve, where the first formula starts and ends]
  it.each([
    ['ln(x)/x', 'ln(x)', -1, 10, 2.3, 'down', 'inside'],
    ['1/sqrt(x-0.4)', '2', -5, 5, 1, 'up', 'inside'],
    ['1/sqrt(0.4-x)', '2', -5, 5, 1, 'inside', 'up'],
    ['1/(x-5)', '2', -5, 5, 1, 'inside', 'down'],
    ['1/(5-x)', 'sin(x)', -5, 5, 2, 'inside', 'up'],
    ['1/(x+5)', '2', -5, 5, 1, 'up', 'inside'],
    ['1/(x+5)', 'sin(x)', -5, 5, 2, 'up', 'inside'],
  ])('follows %s, with a pole that is open on one side, beside %s from %d to %d', (fn, other, xMin, xMax, height, start, end) => {
    const { paths, ...box } = plot([fn, other], xMin, xMax);
    expect(share(box, height)).toBeGreaterThan(0.15);
    const pieces = ends(paths[0]);
    expect(pieces).toHaveLength(1);
    expect(pieces.flat().map((y) => (y < 0 ? 'up' : y > 361 ? 'down' : 'inside'))).toEqual([start, end]);
  });

  it.each([
    ['(x-c)^-1.5', 'up'],
    ['ln(x-c)', 'down'],
    ['ln(x-c)/(x-c)', 'down'],
    ['-1/sqrt(x-c)', 'down'],
    ['exp(1/(x-c))', 'up'],
  ])('keeps a sine readable beside %s wherever its pole lies', (fn, way) => {
    for (const c of [-5, -4.99, -3.3, -1.0137, 0, 0.4, 1.1, 2.7183, 3.5069]) {
      const { paths, ...box } = plot([fn.replaceAll('c)', `(${c}))`), 'sin(x)']);
      expect(share(box, 2), `c = ${c}`).toBeGreaterThan(0.19);
      const start = ends(paths[0]).at(-1)?.[0] ?? NaN;
      expect(start < 0 ? 'up' : start > 360 ? 'down' : `starts at ${start}`, `c = ${c}`).toBe(way);
    }
  });

  it('finds a pole close to the end of the gap between two samples', () => {
    for (const c of [-2.1, -0.0037, 0.0296, 0.0329, 1.8471, 3.9999]) {
      for (const [fn, end] of [[`1/sqrt(x-(${c}))`, 0], [`1/sqrt(${c}-x)`, 1]] as const) {
        const y = ends(plot([fn, 'sin(x)']).paths[0])[0]?.[end];
        expect(y, fn).toBeLessThan(0);
      }
    }
  });

  it.each([
    ['exp(x)', 'x', Math.exp(5)],
    ['x^9', '9*x^8', 9 * 5 ** 8],
    ['exp(-1000*(x-1.1)^2)', '0.01*x', 1],
    ['1000000*exp(-1000000*(x-1.1)^2)', '10000*x', 1000000],
  ])('shows %s with %s up to its top', (fn, other, top) => expect(plot([fn, other]).yMax / top).toBeCloseTo(1, 6));

  it('sees no pole where only the last value is infinite and the curve does not rise towards it', () =>
    expect(plot(['exp(1/(x-5))+cos(3*x)', '0.2*sin(5*x)'], 0, 5).yMax).toBeCloseTo(Math.exp(-0.2) + 1, 6));

  it('keeps an ordinary narrow top in one piece', () => {
    for (const fn of ['exp(-(x-0.01)^2*1000)', 'cos(20*x)', '1/((x-0.25)^2+0.001)']) expect(plot([fn, '100*x']).paths[0]?.match(/M/g)).toHaveLength(1);
  });

  it.each([4.7, 4.75, 4.8])('keeps a sine a wave beside a short branch next to a pole at %d, and shows some of the branch', (c) => {
    for (const fn of [`ln(x-${c})/(x-${c})`, `(x-${c})^-1.5`]) {
      const { paths, ...box } = plot(['sin(x)', fn]);
      expect(share(box, 2), fn).toBeGreaterThan(0.12);
      expect(paths[1]?.split(/[ML]/).filter((p) => Math.abs(Number(p.split(' ')[1]) - 180) <= 181).length, fn).toBeGreaterThan(1);
    }
  });

  /** How many pieces of a path have a point in the picture. */
  const piecesSeen = (d = '') => d.split('M').slice(1).filter((piece) => piece.split('L').some((p) => Math.abs(Number(p.split(' ')[1]) - 180) <= 181)).length;

  it.each([
    [['0.2*sin(x)', '1/ln(x-4)'], -1, 3],
    [['sin(x)', '10+1/ln(x-4)'], -5, 13],
  ])('cuts %j and keeps both branches of the short curve in the picture', (fns, yMin, yMax) => {
    const { paths, ...box } = plot(fns, -5, 5.5);
    expect(piecesSeen(paths[1])).toBe(2);
    expect(box).toMatchObject({ yMin: expect.closeTo(yMin, 1), yMax: expect.closeTo(yMax, 1) });
  });

  // From before the rule for short branches: the range, and the pieces of the second curve that the picture showed.
  it.each([
[['sin(x)', '1/ln(x-3.96)^2'], 5, -0.999991473, 4.99995736, 1],
    [['sin(x)', 'sqrt(x-3.5)/(x-4.96)'], 5, -4.99995736, 4.99995736, 1],
    [['0.2*sin(x)', '1/ln(x-3.9)'], 5, -0.999991473, 0.999991473, 1],
    [['0.2*sin(x)', '1/ln(x-3.8)'], 5, -0.999991473, 0.999991473, 1],
    [['sin(x)', 'sqrt(1-x^2)/(x*(x-0.5)*(x+0.5))'], 5, -4.99995736, 4.99995736, 2],
    [['0.2*sin(x)', '1/ln(x-4)'], 5.3, -0.999961822, 0.999946622, 1],
    [['0.2*sin(x)', '1/ln(x-4)'], 5.5, -39.4978902, 100.499171, 2],
    [['sin(x)', '10+1/ln(x-4)'], 5.5, -29.4978902, 110.499171, 2],
    [['0.2*sin(x)', '1/ln(x-1)'], 5, -0.999991473, 0.999991473, 2],
    [['0.2*sin(x)', '1/ln(x-2.4)'], 5, -14.4942511, 15.4946222, 2],
    [['0.2*sin(x)', '1/ln(x-2.55)'], 5, -19.4957257, 20.4959343, 2],
    [['0.2*sin(x)', '1/ln(x-2.8)'], 5, -14.4942511, 15.4946222, 2],
    [['0.2*sin(x)', '1/ln(x-3.2)'], 5, -14.4942511, 15.4946222, 2],
    [['0.2*sin(x)', '1/ln(x-3.5)'], 5, -0.999991473, 0.999991473, 1],
    [['0.2*sin(x)', '1/ln(x-3.7)'], 5, -0.999991473, 0.999991473, 1],
    [['exp(-x^2)', '5+sqrt(1-(x-(-4.5))^2)/(x-(-4.5))'], 5, -24.9833287, 34.9833287, 2],
    [['exp(-x^2)', '5+sqrt(1-(x-0)^2)/(x-0)'], 5, -9.96662955, 19.9666295, 2],
    [['exp(-x^2)', '5+sqrt(1-(x-2)^2)/(x-2)'], 5, -9.96662955, 19.9666295, 2],
    [['exp(-x^2)', '5+sqrt(1-(x-4.8)^2)/(x-4.8)'], 5, -2, 3, 1],
  ])('makes the range of %j up to %d no wider than %d to %d, and still shows %d of its pieces', (fns, end, low, high, pieces) => {
    const { paths, yMin, yMax } = plot(fns, -5, end);
    expect(yMin).toBeGreaterThan(low - 1e-6);
    expect(yMax).toBeLessThan(high + 1e-6);
    expect(piecesSeen(paths[1])).toBeGreaterThanOrEqual(pieces);
  });

  // The ranges from before the rule for short branches.
  it.each([
    [['ln(x-4)', '10+cos(x)'], -3.40119738, 11],
    [['ln(x-4)', '5+x/5'], -3.40119738, 6],
  ])('cuts nothing off a short curve that is not many times as high: %j', (fns, yMin, yMax) =>
    expect(plot(fns)).toMatchObject({ yMin: expect.closeTo(yMin, 6), yMax: expect.closeTo(yMax, 2) }),
  );

  it('follows a branch with a value at one sample only', () => {
    expect(ends(plot(['sin(x)', '1/sqrt(x-4.98)']).paths[1])[0]?.[0]).toBeLessThan(0);
    expect(ends(plot(['sin(x)', 'ln(x-4.98)']).paths[1])[0]?.[0]).toBeGreaterThan(360);
  });

  // Recorded before the rule for short branches.
  it.each([
    [['x^2', '-x', '20'], -5, 5, -5, 25],
    [['sin(x)', '1/x'], -5, 5, -4.28571429, 4.28571429],
    [['sin(x)', '1/x', '-1/x^2'], -5, 5, -4.99995736, 4.28571429],
    [['tan(x)', '1/cos(x)^2'], -5, 5, -18.4056811, 92.0284055],
    [['ln(abs(x^2-2))', 'x'], -5, 5, -5, 5],
    [['sin(x)', 'exp(3*x)', 'exp(5*x)', 'exp(7*x)'], -5, 5, -0.999991473, 4.99995736],
    [['2+0.001*x', 'sin(x)'], -5, 5, -0.999991473, 2.005],
    [['ln(x)/x', 'ln(x)'], -1, 10, -7.43165594, 2.28408162],
    [['1/sqrt(x-0.4)', '2'], -5, 5, 0.469668218, 3.16227766],
    [['1/(5-x)', 'sin(x)'], -5, 5, -0.999991473, 4.28571429],
    [['ln(x-3.5069)/(x-3.5069)', 'sin(x)'], -5, 5, -4.99995736, 0.999991473],
    [['x^3-3*x', '3*x^2-3'], -2.5, 2.5, -8.125, 15.75],
  ])('keeps the range of %j from %d to %d', (fns, xMin, xMax, yMin, yMax) =>
    expect(plot(fns, xMin, xMax)).toMatchObject({ yMin: expect.closeTo(yMin, 6), yMax: expect.closeTo(yMax, 6) }),
  );

  it('ignores a curve without any value', () => {
    expect(plot(['sqrt(-1)', 'x'])).toMatchObject({ yMin: -5, yMax: 5 });
    expect(plot(['sqrt(-1)', 'ln(-1)'])).toMatchObject({ paths: ['', ''], yMin: -1, yMax: 1 });
  });
});

describe('slopeAt', () => {
  it.each([
    ['x^2', 1, 2],
    ['x^2', 0, 0],
    ['100+cos(x)', 0, 0],
    ['sin(100*x)', 0, 100],
    ['exp(x)', 1, Math.E],
    ['3', 2, 0],
    ['1000*x', 0, 1000],
    ['1000*x', 3, 1000],
  ])('%s at %d has slope %d', (fn, x, slope) => expect(slopeAt(compile(fn, ['x']), x, 10)).toBeCloseTo(slope, 4));

  it.each([
    ['x^3-9*x^2+27*x-27', 3, 10, 0],
    ['x^3+9*x^2+27*x+27', -3, 10, 0],
    ['x^3-12*x^2+48*x-64', 4, 10, 0],
    ['x^3+12*x^2+48*x+64', -4, 10, 0],
    ['x*abs(x)', 0, 10, 0],
    ['x^3', 0, 20, 0],
    ['x^3', 0, 100, 0],
    ['x^2-2000*x+1000000', 1000, 2000, 0],
  ])('%s at %d over %d has slope exactly %d', (fn, x, span, slope) => expect(slopeAt(compile(fn, ['x']), x, span)).toBe(slope));

  it.each([
    ['0.000001*x', 0, 10, 1e-6],
    ['exp(x)', -10, 20, Math.exp(-10)],
    ['exp(x)', 0, 100, 1],
    ['x^2', 0.0001, 10, 0.0002],
    ['x^3', 0.01, 100, 0.0003],
    ['tanh(1000*x)', 0, 10, 1000],
    ['tanh(100000*x)', 0, 10, 100000],
  ])('%s at %d over %d keeps its small or steep slope', (fn, x, span, slope) => expect((slopeAt(compile(fn, ['x']), x, span) ?? NaN) / slope).toBeCloseTo(1, 2));

  it('still sees a corner beside large values', () => expect(slopeAt(compile('exp(x)+abs(x)', ['x']), 0, 100)).toBeUndefined());

  it.each([['abs(x)', 0], ['1/x', 0], ['sqrt(x)', 0], ['sqrt(abs(x))', 0], ['floor(x)', 1], ['ln(x)', -1]])('%s at %d has none', (fn, x) =>
    expect(slopeAt(compile(fn, ['x']), x, 10)).toBeUndefined(),
  );

  it.each([
    ['(x+abs(x))^(1/3)-(abs(x)-x)^(1/3)', 0],
    ['1000+(x-3+abs(x-3))^(1/3)-(abs(x-3)-x+3)^(1/3)', 3],
    ['(x+abs(x))^0.9-(abs(x)-x)^0.9', 0],
    ['floor(x)+ceil(x)', 0],
  ])('%s at %d has none, though both sides are equally steep', (fn, x) => expect(slopeAt(compile(fn, ['x']), x, 10)).toBeUndefined());
});

describe('compileSecant', () => {
  const secant = (fn: string, x: number, h: number, xMin = -5, xMax = 5) => compileSecant(fn)(x, h, xMin, xMax);

  it.each([
    ['x^2', 1, 1, 3],
    ['x^2', 1, 0.01, 2.01],
    ['x^2', 1, -0.01, 1.99],
    ['x^2', 1, -2, 0],
    ['x^2', 1, 0.00001, 2.00001],
    ['abs(x)', 0, 0.5, 1],
    ['abs(x)', 0, -0.5, -1],
    ['sqrt(x)', 0, 0.01, 10],
    ['floor(x)', 0.5, 1, 1],
    ['floor(10*x)', 0.5, 0.2, 10],
    ['1/x', -1, 2, 1],
    ['0.000001*x', 0, 0.1, 1e-6],
    ['3', 1, 0.5, 0],
  ])('of %s from %d with h = %d has the slope %d', (fn, x, h, slope) => expect(secant(fn, x, h)).toEqual({ x: expect.closeTo(x + h, 12), y: expect.any(Number), slope: expect.closeTo(slope, 9) }));

  it('approaches the slope of the tangent from both sides', () => {
    for (const side of [1, -1]) {
      const gaps = [1, 0.1, 0.01, 0.001].map((h) => {
        const line = secant('sin(x)', 1, side * h);
        return 'why' in line ? NaN : Math.abs(line.slope - Math.cos(1));
      });
      gaps.slice(1).forEach((gap, i) => expect(gap).toBeLessThan((gaps[i] ?? NaN) / 5));
    }
  });

  it('gives no slope that is made of rounding errors, however small h is', () => {
    for (const [fn, x, slope] of [['x^2', 1, 2], ['sin(x)', 1, Math.cos(1)], ['exp(x)', 4, Math.exp(4)], ['x^3-9*x^2+27*x-27', 3, 0], ['100000000+x', 0, 1], ['(x+10000000000)-10000000000', 0.0014, 1]] as const) {
      const results = Array.from({ length: 17 }, (_, i) => secant(fn, x, 10 ** -i, -10, 10));
      for (const [i, line] of results.entries()) if ('slope' in line && i > 4) expect(Math.abs(line.slope - slope) / Math.max(1, slope), `${fn}, h = 1e-${i}`).toBeLessThan(2e-3);
      expect(results.at(-1), fn).toMatchObject({ why: 'inexact' });
    }
  });

  it.each([
    ['x^2', 1, 0, 'samePoint'],
    ['1/x', 0, 1, 'noStart'],
    ['1/x', -1, 1, 'noEnd'],
    ['1/(x-0.7)', 0.4, 0.3, 'noEnd'],
    ['atan(1/x)', -1, 1, 'noEnd'],
    ['sqrt(x)', 1, -2, 'noEnd'],
    ['x^2', 4, 1.5, 'outside'],
    ['x^2', -4, -1.5, 'outside'],
  ])('of %s from %d with h = %d is %s', (fn, x, h, why) => expect(secant(fn, x, h)).toMatchObject({ why }));

  it('reaches the end of the graph, also when the sum rounds to just beyond it', () => {
    expect(secant('x', 0.1, 0.2, 0, 0.3)).toMatchObject({ slope: expect.closeTo(1, 9) });
    expect(secant('x', 4, 1)).toMatchObject({ y: 5 });
  });

  it.each([
    ['ln(x)', 1.2, -1.1, 0.1, 5, 0.1],
    ['ln(x)', 4.1, -4, 0.1, 5, 0.1],
    ['ln(x)', 0.15, -0.14, 0.01, 5, 0.01],
    ['x', 1.141592653589793, 2, -Math.PI, Math.PI, Math.PI],
    ['x', 1.718281828459045, 1, 0, Math.E, Math.E],
    ['sqrt(2.718281828459045-x)', 0, Math.E, 0, 5, Math.E],
    ['x', 0, 0.30000000000000004, 0, 0.3, 0.3],
  ])('of %s from %d with h = %d on [%d, %d] ends at exactly %d', (fn, x, h, xMin, xMax, end) => {
    const line = secant(fn, x, h, xMin, xMax);
    expect(line).toMatchObject({ x: end });
    const f = compile(fn, ['x']);
    expect('slope' in line ? line.slope : line.why).toBeCloseTo((f({ x: end }) - f({ x })) / h, 6);
  });

  it('takes the value at the decimal that x + h stands for', () => {
    expect(secant('floor(10*x)', 2.3, -2.2)).toEqual({ x: 0.1, y: 1, slope: expect.closeTo(10, 12) });
    expect(secant('sqrt(x-0.1)', 2.3, -2.2)).toEqual({ x: 0.1, y: 0, slope: expect.closeTo(Math.sqrt(2.2) / 2.2, 6) });
  });

  it('does not round a sum of numbers with more digits, which could move it past a root or a jump', () => {
    expect(secant('sqrt(2-x^2)', 1, 0.41421356237309515, -10, 10)).toMatchObject({ y: 0, slope: expect.closeTo(-1 - Math.SQRT2, 6) });
    expect(secant('floor(3*x)', 1.3333333333333333, -1)).toMatchObject({ y: 1, slope: expect.closeTo(3, 9) });
    expect(secant('sqrt(cos(x))', -4 * Math.PI, 3.5 * Math.PI, -4 * Math.PI, 4 * Math.PI)).toMatchObject({ y: 0, slope: expect.closeTo(-1 / (3.5 * Math.PI), 6) });
  });

  it('meets the sum of any two decimals, and still sees a point just outside', () => {
    for (let i = 1; i < 1000; i += 7) {
      for (let j = 1; j < 1000; j += 11) expect(secant('x', i / 100, -j / 100, -20, 20).x, `${i} - ${j}`).toBeCloseTo((i - j) / 100, 20);
    }
    expect(secant('x', 1.2, -1.1001, 0.1, 5)).toMatchObject({ x: 0.0999, why: 'outside' });
    expect(secant('x', 4, 1.000001)).toMatchObject({ why: 'outside' });
  });
});

describe('midpointSum', () => {
  it('adds the rectangles, below the axis as negative, and closes in on the integral', () => {
    const square = compile('x^2', ['x']);
    expect(midpointSum(square, 0, 2, 2)).toEqual({ sum: 2.5, bars: [{ x: 0, height: 0.25 }, { x: 1, height: 2.25 }] });
    expect(midpointSum(square, 0, 2, 100).sum).toBeCloseTo(8 / 3, 3);
    expect(midpointSum(compile('x', ['x']), -2, 0, 4).sum).toBe(-2);
    expect(midpointSum(square, 1, 1, 4).sum).toBe(0);
    expect(midpointSum(compile('x^3', ['x']), -50, 50, 3).sum).toBe(0);
    expect(midpointSum(compile('0.000001*x', ['x']), 0, 1, 1).sum).toBeCloseTo(5e-7, 12);
  });

  it('is not a number where the curve has no value', () => {
    expect(midpointSum(compile('sqrt(x)', ['x']), -1, 1, 2).sum).toBeNaN();
    expect(midpointSum(compile('1/x', ['x']), -1, 1, 1).sum).toBeNaN();
  });
});

describe('the numbers on an axis', () => {
  const room = (characters: number) => 11 * characters + 10;
  const texts = (min: number, max: number, grid = 0, locale: 'en' | 'sv' = 'en') => axisNumbers(min, max, 360, locale, room, grid).map(({ text }) => text);

  it('are round, in the language of the page, and only on lines of the grid', () => {
    expect(texts(-7, 7, 1)).toEqual(['-6', '-4', '-2', '0', '2', '4', '6']);
    expect(texts(0, 1)).toEqual(['0', '0.2', '0.4', '0.6', '0.8', '1']);
    expect(texts(0, 1, 0, 'sv')).toEqual(['0', '0,2', '0,4', '0,6', '0,8', '1']);
    expect(texts(-12, 12, 5)).toEqual(['-10', '-5', '0', '5', '10']);
  });

  it('have room and differ, for every range', () => {
    for (const size of [1e-6, 0.003, 0.7, 1, 3.14, 7, 12, 99, 1000, 123456, 1e9])
      for (const [min, max] of [[-size, size], [0, size], [size, 1.5 * size], [-size, size / 3]] as const) {
        const numbers = axisNumbers(min, max, 360, 'en', room);
        const longest = Math.max(0, ...numbers.map(({ text }) => text.length));
        expect(new Set(numbers.map(({ text }) => text)).size).toBe(numbers.length);
        numbers.slice(1).forEach(({ at }, i) => expect(((at - (numbers[i]?.at ?? 0)) / (max - min)) * 360).toBeGreaterThanOrEqual(room(longest) - 0.01));
        for (const { at } of numbers) expect(at >= min - size / 500 && at <= max + size / 500).toBe(true);
      }
  });

  it('say the range only when they stand at both ends', () => {
    const numbers = axisNumbers(-4, 4, 360, 'en', room, 1);
    expect([tellsEnds(numbers, [-4, 4], 'en'), tellsEnds(numbers, [-5, 5], 'en'), tellsEnds([], [-4, 4], 'en')]).toEqual([true, false, false]);
  });

  it('come at once: no label is made for a step without room, and a range too small for a number has none', () => {
    let labelled = 0;
    const counted = (characters: number) => ((labelled += characters > 0 ? 1 : 0), room(characters));
    for (const [min, max] of [[-5, 5], [0, 1], [-1e6, 1e6], [0, 1e-5]] as const) {
      labelled = 0;
      expect(axisNumbers(min, max, 360, 'en', counted).length).toBeGreaterThan(2);
      expect(labelled).toBeLessThanOrEqual(4);
    }
    expect([axisNumbers(0, 1e-322, 360, 'en', room), axisNumbers(0, 0, 360, 'en', room)]).toEqual([[], []]);
  });

  it('never stand under an arrow or the arc of the angle', () => {
    const numbers = (widget: Parameters<typeof show>[0]) => [...show(widget).html.matchAll(/text-anchor="(middle|end)" class="qm-widget-number">([^<]+)/g)].map((found) => `${found[1]} ${found[2]}`);
    // w = (-2, -4) passes over the minus sign of -1 beside the y-axis, and not over the one below the x-axis.
    const span = numbers({ type: 'combination', vectors: [[1, 2], [-2, -4]], weights: [1, 0], range: 4, caption: '' });
    expect(span).not.toContain('end -1');
    expect(span).toContain('middle -1');
    expect(span).toContain('end 1');
    // The arc from (1, 0) to (0, -1) runs through the number 1 below the x-axis, and the arrow to (0, -4) stands beside those of the y-axis.
    expect(numbers({ type: 'eigen', matrix: [[0, 1], [-4, 0]], vector: [3, 0], range: 4, caption: '' })).not.toContain('middle 1');
  });

  it('never stand under the name of an arrow', () => {
    for (let i = 0; i < 24; i++) {
      const vector = [3 * Math.cos((i * Math.PI) / 12), 3 * Math.sin((i * Math.PI) / 12)];
      const { html } = show({ type: 'eigen', matrix: [[2, 1], [1, 2]], vector, caption: '' });
      const chips = [...html.matchAll(/<rect x="(\S+)" y="(\S+)" width="(\S+)" height="28"/g)].map((c) => c.slice(1).map(Number));
      const numbers = [...html.matchAll(/<text x="(\S+)" y="(\S+)" dy="(1|0.35)em" text-anchor="(middle|end)" class="qm-widget-number">([^<]+)/g)];
      expect(chips.length).toBeGreaterThan(0);
      expect(numbers.length).toBeGreaterThan(0);
      for (const [, x, y, , anchor, text = ''] of numbers)
        for (const [left = 0, top = 0, width = 0] of chips) {
          const middle = [Number(x) - (anchor === 'end' ? 6 * text.length : 0), Number(y) + (anchor === 'end' ? 0 : 12)] as const;
          expect(middle[0] > left && middle[0] < left + width && middle[1] > top && middle[1] < top + 28, `${text} at ${15 * i}°`).toBe(false);
        }
    }
  });
});

describe('matrix maths', () => {
  it('moves vectors and takes the determinant', () => {
    expect(applyMatrix([[1, 2], [3, 4]], [5, 6])).toEqual([17, 39]);
    expect(determinant([[1, 2], [3, 4]])).toBe(-2);
  });

  it('fits the view and spaces the grid', () => {
    expect(matrixView([[0, 0], [1, 0]])).toEqual({ extent: 2, grid: 1 });
    expect(matrixView([[0, -3.2]])).toEqual({ extent: 4, grid: 1 });
    expect(matrixView([[200, 0]])).toEqual({ extent: 200, grid: 100 });
  });

  it('draws no arrow for a vector sent to zero', () => {
    expect(arrowShape([0, 0], [0, 0])).toBeUndefined();
    expect(arrowShape([0, 0], [50, 0])).toEqual({ shaft: 'M0.0 0.0L35.6 0.0', head: 'M50.0 0.0L32.0 8.1L35.6 0.0L32.0 -8.1Z' });
    // The head of a short arrow never reaches back past where it starts.
    expect(arrowShape([0, 0], [0, 9])?.head).toMatch(/^M0\.0 9\.0L\S+ 0\.0L/);
  });
});

describe('text alternatives', () => {
  it('states the point and the slope, or why there is none', () => {
    expect(describeTangent([1.5, 2.25], 3, 'en')).toBe('Point (1.5, 2.25). Slope of the tangent: 3.');
    expect(describeTangent([1.5, 2.25], 3, 'sv')).toBe('Punkt (1,5; 2,25). Tangentens lutning: 3.');
    expect(describeTangent([0, 0], undefined, 'en')).toBe('Point (0, 0). The slope is not defined here.');
    expect(describeTangent([0, Infinity], undefined, 'sv')).toBe('Kurvan har inget värde i x = 0.');
  });

  it('states h and the slope of the secant, or why there is none', () => {
    expect(describeSecant(0.5, { x: 1.5, y: 2.25, slope: 2.5 }, 'en')).toBe('h = 0.5. Second point (1.5, 2.25). Slope of the secant: 2.5.');
    expect(describeSecant(0.5, { x: 1.5, y: 2.25, slope: 2.5 }, 'sv')).toBe('h = 0,5. Andra punkten (1,5; 2,25). Sekantens lutning: 2,5.');
    expect(describeSecant(0, { x: 1, why: 'samePoint' }, 'en')).toBe('h = 0. No secant: it needs two points.');
    expect(describeSecant(0, { x: 1, why: 'samePoint' }, 'sv')).toBe('h = 0. Ingen sekant: den behöver två punkter.');
    expect(describeSecant(1, { x: 1, why: 'noStart' }, 'en')).toBe('h = 1. No secant: the curve has no value at x.');
    expect(describeSecant(1.5, { x: 5.5, why: 'outside' }, 'sv')).toBe('h = 1,5. Ingen sekant: x + h = 5,5 ligger utanför grafen.');
    expect(describeSecant(1, { x: 0, why: 'noEnd' }, 'en')).toBe('h = 1. No secant: the curve has no value at x + h = 0.');
    expect(describeSecant(1e-12, { x: 1, why: 'inexact' }, 'en')).toBe('h = 1·10⁻¹². No secant: its slope cannot be calculated accurately with this h.');
  });

  it('states x and the value of each curve, or that it has none or lies outside the picture', () => {
    const curves = [{ name: 'sin(x)', y: 0.4794 }, { name: 'ln(x)', y: undefined }, { name: 'g', y: 200 }];
    expect(describeValues(0.5, curves, (y) => y < 10, 'en')).toBe('x = 0.5.\nsin(x): 0.479.\nln(x): no value.\ng: 200 (outside the picture).');
    expect(describeValues(0.5, curves, (y) => y < 10, 'sv')).toBe('x = 0,5.\nsin(x): 0,479.\nln(x): saknar värde.\ng: 200 (utanför bilden).');
  });

  it('states small values, which only the other widgets take for rounding errors', () => {
    const curves = [{ name: 'f', y: Math.exp(-25) }];
    expect(describeValues(5, curves, () => true, 'en')).toBe('x = 5.\nf: 1.389·10⁻¹¹.');
    expect(describeValues(5, curves, () => true, 'sv')).toBe('x = 5.\nf: 1,389·10⁻¹¹.');
  });

  it('names a curve by its label, or by its formula', () => {
    expect(curveNames({ fn: 'x^2', curves: [{ fn: '2*x', label: "f'(x)" }, { fn: '2' }] })).toEqual(['x^2', "f'(x)", '2']);
    expect(curveNames({ fn: 'x^2' })).toEqual(['x^2']);
  });

  it('states the limits, the rectangles and the sum', () => {
    const f = compile('x^2', ['x']);
    expect(describeArea(f, 0, 2, 2, 'en')).toBe('Area between the curve and the x-axis from 0 to 2, 2 rectangles. Sum: 2.5.');
    expect(describeArea(f, 0, 2, 1, 'sv')).toBe('Arean mellan kurvan och x-axeln från 0 till 2, 1 rektangel. Summa: 2.');
    expect(describeArea(compile('sqrt(x)', ['x']), -1, 0, 2, 'en')).toContain('The sum is not defined');
  });

  it('states where the vectors go and the determinant', () => {
    expect(describeMatrix([[2, 1], [0, 1]], [[1, 2]], 'en')).toBe('e₁ = (1, 0) → (2, 0), e₂ = (0, 1) → (1, 1), v₁ = (1, 2) → (4, 2). Determinant: 2.');
    expect(describeMatrix([[0.5, 0], [0, 1]], [], 'sv')).toBe('e₁ = (1; 0) → (0,5; 0), e₂ = (0; 1) → (0; 1). Determinant: 0,5.');
  });
});

describe('formatNumber', () => {
  it('rounds, hides rounding noise and never writes minus zero', () => {
    expect([1012000, -1234567890, 5.82e-8].map((n) => formatNumber(n, 'en'))).toEqual(['1.012·10⁶', '-1.235·10⁹', '5.82·10⁻⁸']);
    expect(formatNumber(1234567890, 'sv')).toBe('1,235·10⁹');
    expect([1.99999999, 1e-12, -0, 1000.5, 0.000412].map((n) => formatNumber(n, 'en'))).toEqual(['2', '0', '0', '1000.5', '0.000412']);
  });
});

describe('numbers for a screen reader', () => {
  const RAISED = /[⁰¹²³⁴⁵⁶⁷⁸⁹⁻]/;

  it('says a small, a large and a negative number in words, and an ordinary one as it is seen', () => {
    expect([1.389e-11, 1.012e6, -1234567890, -5.82e-8, 2e6].map((n) => sayNumber(n, 'en', 0))).toEqual([
      '1.389 times 10 to the power of minus 11', '1.012 times 10 to the power of 6', 'minus 1.235 times 10 to the power of 9', 'minus 5.82 times 10 to the power of minus 8', '2 times 10 to the power of 6',
    ]);
    expect([1.389e-11, -1234567890].map((n) => sayNumber(n, 'sv', 0))).toEqual(['1,389 gånger 10 upphöjt till minus 11', 'minus 1,235 gånger 10 upphöjt till 9']);
    for (const locale of ['en', 'sv'] as const) for (const n of [0, 1e-12, -1.5, 1000.5, 0.000412, 999999]) expect(sayNumber(n, locale)).toBe(formatNumber(n, locale));
  });

  it('a graph with three curves and a point: the picture, the slider and the values', () => {
    const widget = { type: 'graph', fn: 'x', xMin: 0, xMax: 1e-6, at: 2e-7, curves: [{ fn: '-x', label: '3·10⁶ m' }, { fn: 'x+1' }] };
    const en = show(widget);
    const said = 'x = 2 times 10 to the power of minus 7.\nx: 2 times 10 to the power of minus 7.\n3·10⁶ m: minus 2 times 10 to the power of minus 7.\nx+1: 1.';
    expect(en.announced).toBe(said);
    expect(en.label).toBe(`Graphs of x; 3·10⁶ m; x+1. ${said}`);
    expect(en.values).toEqual(['2 times 10 to the power of minus 7']);
    expect(en.heard).toContain('x = 2 times 10 to the power of minus 7');
    expect(en.heard).toContain('x ∈ [0, 1 times 10 to the power of minus 6]');
    expect(en.seen).toContain('x = 2·10⁻⁷.\nx: 2·10⁻⁷.\n3·10⁶ m: -2·10⁻⁷.\nx+1: 1.');
    expect(en.seen).toContain('x ∈ [0, 1·10⁻⁶]');
    expect(show(widget, 'sv').values).toEqual(['2 gånger 10 upphöjt till minus 7']);
  });

  it('the slider of a graph alone keeps its digits, and gets words only for a power of ten', () => {
    const slider = (value: number) => show({ type: 'graph', fn: 'a*x', sliders: [{ name: 'a', min: 0, max: 2e6, value }] });
    expect(slider(1234567).values).toEqual(['1234567']);
    expect(slider(2e-7).values).toEqual(['2 times 10 to the power of minus 7']);
    expect(slider(2e-7).seen).toContain('a = 2e-7');
  });

  it('a tangent with its secant, an area and a matrix are heard without raised digits', () => {
    const tangent = show({ type: 'tangent', fn: 'x', at: 1, h: 1e-5 }, 'sv');
    expect(tangent.announced).toContain('h = 1 gånger 10 upphöjt till minus 5.');
    expect(tangent.seen).toContain('h = 1·10⁻⁵');
    const area = show({ type: 'area', fn: 'x', xMin: 0, xMax: 4e6 });
    expect(area.announced).toBe('Area between the curve and the x-axis from 0 to 4 times 10 to the power of 6, 4 rectangles. Sum: 8 times 10 to the power of 12.');
    expect(area.label).toBe(`Graph of y = x. ${area.announced}`);
    const matrix = show({ type: 'matrix', matrix: [[0.00002, 0], [0, 1]] });
    expect(matrix.label).toMatch(/^The unit square moved by the matrix with rows \(2 times 10 to the power of minus 5, 0\) and \(0, 1\)\. e₁ = \(1, 0\) → \(2 times 10 to the power of minus 5, 0\)/);
    expect(matrix.values[0]).toBe('2 times 10 to the power of minus 5');
    expect(matrix.announced).toMatch(/Determinant: 2 times 10 to the power of minus 5\.$/);
    for (const { label, values, announced } of [tangent, area, matrix]) expect([label, ...values, announced].join(' ')).not.toMatch(RAISED);
  });

  it('ordinary numbers stand once in the page, as before', () => {
    for (const widget of [{ type: 'tangent', fn: 'x^2', h: 1 }, { type: 'area', fn: 'x' }, { type: 'matrix', matrix: [[2, 1], [0, 1]] }, { type: 'graph', fn: 'x', at: 1 }]) {
      const { html, seen, heard } = show(widget);
      const range = /<p class="qm-widget-said">([^<]*)<\/p>/.exec(html)?.[1] ?? '';
      expect(html).not.toContain('<span class="qm-widget-said"');
      expect(heard.replace(range, '')).toBe(seen);
    }
  });

  it('prints every widget in dark colours on white, with or without a legend', () => {
    const css = readFileSync(new URL('../src/widgets/widgets.css', import.meta.url), 'utf8');
    const print = /@media print \{\s*([^{]*?) \{([^}]*)\}/.exec(css);
    expect(print?.[1]).toBe('.qm-widget');
    for (const rule of ['--qm-text: #000', '--qm-border: #6b7280', '--qm-accent: #b45309', '--qm-good: #15803d', 'color-scheme: light', 'background: #fff', '  color: #000']) expect(print?.[2]).toContain(`${rule};`);
    // `.qm-widget` itself, on screen, has the same weight: the later rule wins.
    expect(css.lastIndexOf('\n.qm-widget {')).toBeLessThan(css.indexOf('@media print'));
  });
});

describe('the figures for linear algebra as they are drawn', () => {
  const EIGEN = { type: 'eigen', matrix: [[1, 2], [2, 1]] };
  const count = (html: string, text: string) => html.split(text).length - 1;

  it('fill defaults', () =>
    expect(parseWidget(EIGEN)).toEqual({ ok: true, widget: { ...EIGEN, matrices: [], vector: [2, 1], fixedMatrix: false, fixedVectors: false, power: false, range: 5 } }));

  it.each([
    ['Ae₂', { type: 'transform', matrix: [[1, 1], [-1, 0.5]], vectors: [[2, 1]] }, '<polygon points="([^"]*)" stroke-dasharray'],
    ['Ae₂', { type: 'transform', matrix: [[1, 0.5], [0, 0.5]] }, '<polygon points="([^"]*)" stroke-dasharray'],
    ['Ae₁', { type: 'transform', matrix: [[0.5, 0], [0.5, 1]] }, '<polygon points="([^"]*)" stroke-dasharray'],
    ['p', { type: 'projection', vector: [1, 3], onto: [[3, 1]] }, '<polyline points="([^ "]+ [^ "]+ [^ "]+)"'],
    ['p', { type: 'projection', vector: [-1, 3], onto: [[3, 1]] }, '<polyline points="([^ "]+ [^ "]+ [^ "]+)"'],
  ])('the name %s stands clear of the square and the right angle (%#)', (name, widget, shape) => {
    const { html } = show(widget);
    const [x = NaN, y = NaN] = (new RegExp(`<text x="([^"]*)" y="([^"]*)"[^>]*>${name}<`).exec(html) ?? []).slice(1).map(Number);
    const corners = (new RegExp(shape).exec(html)?.[1] ?? '').split(' ').map((corner) => corner.split(',').map(Number));
    expect(corners.length).toBeGreaterThan(2);
    const ends = name === 'p' ? corners : [...corners, corners[0] ?? []];
    for (const [i, [a = NaN, b = NaN]] of ends.slice(0, -1).entries()) {
      const [c = NaN, d = NaN] = ends[i + 1] ?? [];
      for (let t = 0; t <= 1; t += 0.05) expect(Math.abs(a + t * (c - a) - x) < 6 * name.length && Math.abs(b + t * (d - b) - (y - 6)) < 11).toBe(false);
    }
  });

  it('give each movable vector a handle that says where it is', () => {
    const { html, values } = show({ ...EIGEN, vector: [2, 0.5] }, 'sv');
    expect(html).toContain('role="slider" tabindex="0" aria-label="Vektorn v"');
    expect(values[0]).toBe('v = (2; 0,5)');
    expect(values).toHaveLength(5);
    // Of 424 units: 212 + 72 from the left, 212 - 18 from the top.
    expect(html).toMatch(/style="left:66\.98[^;]*%;top:45\.75[^"]*%"/);
    const { html: line } = show({ type: 'projection', vector: [1, 3], onto: [[3, 1]] });
    expect(count(line, 'qm-widget-handle')).toBe(2);
  });

  it('leave out what the author fixed', () => {
    const { html, seen } = show({ ...EIGEN, fixedMatrix: true, fixedVectors: true });
    expect(html).not.toContain('role="slider"');
    expect(html).not.toContain('type="range"');
    expect(seen).not.toContain('Turn v around');
    expect(show({ type: 'combination', vectors: [[1, 2], [-2, -4]], fixedVectors: true }).values).toEqual(['1', '1']);
    expect(show({ type: 'projection', vector: [1, 2, 3], onto: [[1, 0, 0]], fixedVectors: true }).values).toEqual(['240°']);
  });

  it('draw no broken shape in a special case', () => {
    const zero = [0, 0];
    for (const widget of [
      { ...EIGEN, matrix: [zero, zero], vector: zero },
      { type: 'combination', vectors: [zero, zero] },
      { type: 'transform', matrix: [[1, 2], [2, 4]], vectors: [zero, [2, -1]] },
      { type: 'projection', vector: [1, 3], onto: [zero] },
      { type: 'projection', vector: zero, onto: [[1, 1]] },
      { type: 'projection', vector: [0, 0, 2], onto: [[1, 0, 0], [2, 0, 0]] },
      { type: 'projection', vector: [0, 0, 2], onto: [[1, 0, 0], [0, 1, 0]] },
      { type: 'fourier', values: [0, 0] },
    ])
      for (const locale of ['en', 'sv'] as const) expect(show(widget, locale).html).not.toMatch(/NaN|Infinity|undefined/);
  });

  /** Where an arrow with this class, solid or dashed, starts and where its head ends, as plane coordinates for a picture of ±5. */
  const arrows = (html: string, className: string, isDashed = false) =>
    [...html.matchAll(/<g stroke-width="([\d.]+)"(?: class="([^"]*)")?><path d="M(\S+) (\S+)L[^>]*><\/path><path d="M(\S+) (\S+)L/g)]
      .filter((m) => (m[2] ?? '') === className && (m[1] === '2.5') === isDashed)
      .map((m) => m.slice(3, 7).map((n, i) => Math.round(((i % 2 ? -1 : 1) * Number(n) * 50) / 180) / 10 + 0));
  /** Where the names stand. */
  const nameAt = (html: string, name: string) => {
    const [, x, y] = new RegExp(`<text x="([^"]*)" y="([^"]*)"[^>]*>${name}</text>`).exec(html) ?? [];
    return [Number(x) / 36, -Number(y) / 36] as const;
  };

  it('an eigen figure: v and Av where they belong, the shorter one on top', () => {
    const { html } = show({ type: 'eigen', matrix: [[1, 2], [0, -1]], vector: [1, 0.5] });
    expect(arrows(html, 'qm-widget-vector')).toEqual([[0, 0, 1, 0.5]]);
    expect(arrows(html, 'qm-widget-mark')).toEqual([[0, 0, 2, -0.5]]);
    const order = (value: number) => {
      const found = show({ type: 'eigen', matrix: [[value, 0], [0, 3]], vector: [2, 0] }).html;
      return found.indexOf('stroke-width="4" class="qm-widget-vector"') < found.indexOf('stroke-width="4" class="qm-widget-shape"');
    };
    expect([order(0.5), order(2)]).toEqual([true, false]);
  });

  describe('two arrows on each other', () => {
    /** The shafts wider than usual, each with the point furthest along the arrow (4, 2) that it or its head paints. */
    const outlines = (html: string) =>
      [...html.matchAll(/<g stroke-width="(\d+)" class="[^"]*"><path d="([^"]+)"[^>]*><\/path><path d="([^"]+)"/g)].flatMap(([, width, shaft = '', head = '']) => {
        const along = (path: string) => Math.max(...[...path.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map(([, x, y]) => (2 * Number(x) - Number(y)) / Math.sqrt(5)));
        // The shaft ends square across the arrow.
        return Number(width) > 4 ? [{ width: Number(width), end: Math.max(along(shaft), along(head)) }] : [];
      });
    const eigen = (matrix: number[][], vector: number[]) => outlines(show({ type: 'eigen', matrix, vector, range: 3, caption: '' }).html);

    it('are both seen: the lower one has an outline, with a gap around the upper one, and the paint ends at the tip', () => {
      const pair = eigen([[1, 0], [0, 1]], [2, 1]);
      expect(pair.map(({ width }) => width)).toEqual([18, 10]);
      for (const { end } of pair) expect(end).toBeCloseTo(Math.hypot(120, 60), 0);
      // v, w and s: the lowest has the widest outline.
      const three = outlines(show({ type: 'combination', vectors: [[2, 1], [2, 1]], weights: [0, 1], range: 3, caption: '' }).html);
      expect(three.map(({ width }) => width)).toEqual([32, 24, 18, 10]);
      for (const { end } of three) expect(end).toBeCloseTo(Math.hypot(120, 60), 0);
    });

    it('are drawn as usual when they only come near, and when they are short', () => {
      // The third matrix of the power method after two presses: 5° between them, with the tips close.
      expect(eigen([[0.5, 0.2], [0.4, 0.7]], [0.6875, 1])).toEqual([]);
      const { html } = show({ type: 'transform', matrix: [[0.2, 0], [0, 0.2]], range: 4, caption: '' });
      expect(outlines(html)).toEqual([]);
      expect(eigen([[1, 0], [0, 1]], [0.4, 0])).toEqual([]);
    });
  });

  it('a combination: s is av + bw, over the grid of v and w', () => {
    const { html } = show({ type: 'combination', vectors: [[2, 1], [0, 2]], weights: [-1, 2] });
    expect(arrows(html, 'qm-widget-shape')).toEqual([[0, 0, -2, 3]]);
    expect(arrows(html, 'qm-widget-vector', true)).toEqual([[0, 0, -2, -1]]);
    expect(arrows(html, 'qm-widget-mark', true)).toEqual([[-2, -1, -2, 3]]);
    for (const name of ['v', 'w', 's', 'av', 'bw']) expect(html).toContain(`>${name}</text>`);
    expect(show({ type: 'combination', vectors: [[2, 1], [0, 0]] }).html).not.toContain('>bw<');
  });

  it('a transform: the grid follows the images of both base vectors', () => {
    const { html } = show({ type: 'transform', matrix: [[2, 0], [1, 1]], vectors: [[1, 2]] });
    const lines = [...html.matchAll(/<polyline points="([^"]*)"/g)].map((m) => (m[1] ?? '').split(/[ ,]/).map(Number)).map(([x = 0, y = 0, u = 0, v = 0]) => [u - x, y - v] as const);
    const slopes = lines.map(([x, y]) => (Math.abs(x) < 1e-6 ? 'up' : (y / x).toFixed(3)));
    expect([slopes.filter((s) => s === 'up').length, slopes.filter((s) => s === '0.500').length, slopes.length]).toEqual([5, 15, 20]);
    expect(arrows(html, '')).toEqual([[0, 0, 2, 1], [0, 0, 0, 1]]);
    expect(arrows(html, 'qm-widget-vector')).toEqual([[0, 0, 1, 2]]);
    expect(arrows(html, 'qm-widget-mark')).toEqual([[0, 0, 2, 3]]);
  });

  it('a projection: p at its place with its name, the shorter arrow on top', () => {
    const { html } = show({ type: 'projection', vector: [1, 3], onto: [[3, 1]] });
    expect(arrows(html, 'qm-widget-shape')).toEqual([[0, 0, 1.8, 0.6]]);
    expect(arrows(html, '', true)).toEqual([[1.8, 0.6, 1, 3]]);
    const [x, y] = nameAt(html, 'p');
    expect(Math.hypot(x - 1.8, y - 0.6)).toBeLessThan(1);
    const pLast = (onto: number[]) => {
      const found = show({ type: 'projection', vector: [1, 3], onto: [onto] }).html;
      return found.indexOf('stroke-width="4" class="qm-widget-mark"') < found.indexOf('stroke-width="4" class="qm-widget-shape"');
    };
    expect([pLast([3, 1]), pLast([1, 0.5])]).toEqual([true, false]);
  });

  it('a projection in space starts where nothing hides the plane', () =>
    // At 240° the plane of the book's own vectors is seen almost from its edge.
    expect(show({ type: 'projection', vector: [3, 9, 6], onto: [[2, 2, -1], [1, 0, 2]], range: 9 }).values[0]).toBe('300°'));

  it('a singular figure: Ax is the image of x, and the circle becomes the ellipse', () => {
    const { html } = show({ type: 'singular', matrix: [[1, 2], [-2, -1]], range: 5 });
    expect(arrows(html, 'qm-widget-vector')).toEqual([[0, 0, 1, 0]]);
    expect(arrows(html, 'qm-widget-mark')).toEqual([[0, 0, 1, -2]]);
    const [ellipse = [], circle = []] = [...html.matchAll(/<polygon points="([^"]*)"/g)].map((m) => (m[1] ?? '').split(' ').map((p) => Math.hypot(...p.split(',').map(Number)) / 36));
    // The singular values are 3 and 1.
    expect([Math.max(...ellipse), Math.min(...ellipse), Math.max(...circle), Math.min(...circle)].map((n) => n.toFixed(2))).toEqual(['3.00', '1.00', '1.00', '1.00']);
  });

  it('a Fourier sum: the terms asked for, numbered from 0, with room for the curve', () => {
    const { html, seen } = show({ type: 'fourier', values: [1, 2, 6], terms: 2 });
    expect(seen).toContain('Sum of cosine terms: 2 of 3');
    expect(seen).toContain('F₀ = 3, F₁ ≈ -2.887');
    expect(seen).not.toContain('F₂');
    expect(html).toContain('\\sum_{j=0}^{1} F_j \\cos\\frac{(2k+1)j\\pi}{6}');
    const heights = (terms: number, values = [1, 2, 6]) => {
      const curve = / d="([^"]*)"[^>]*class="qm-widget-curve"/.exec(show({ type: 'fourier', values, terms }).html)?.[1] ?? '';
      return curve.split(/[ML]/).slice(1).map((p) => Number(p.split(' ')[1]));
    };
    expect(new Set(heights(1)).size).toBe(1);
    // Each value stands in the middle of its third of the picture.
    expect([...html.matchAll(/<circle cx="([^"]*)"/g)].map((m) => Number(m[1])).filter((x) => x !== 24)).toEqual([100, 300, 500]);
    // With two terms the curve falls from one end to the other; the third bends it.
    const isRising = (ys: number[]) => ys.every((y, i) => i === 0 || y <= (ys[i - 1] ?? 0));
    expect([isRising(heights(2)), isRising(heights(3))]).toEqual([true, false]);
    const wild = heights(16, [-1.1, -5, -8.4, 1.6, -0.8, -5, -2.2, 0.2, -1.5, -5.6, 3.5, -10, 7.1, -3, -5.7, 1.6]);
    expect([Math.min(...wild) > 0, Math.max(...wild) < 360]).toEqual([true, true]);
  });

  it('use the names of the text', () => {
    const { seen, html } = show({ type: 'combination', vectors: [[2, 1], [1, 2]], weightNames: ['c', 'd'] });
    expect(seen).toContain('s = cv + dw = (2, 1) + (1, 2) = (3, 3).');
    expect(html).toContain('>dw</text>');
    expect(seen).not.toMatch(/av|bw/);
    const shown = show({ type: 'projection', vector: [2, 4], onto: [[2, 1]], names: { p: 'b\u0302', a: 'w' } });
    expect(shown.seen).toContain('b\u0302 = (3.2, 1.6), b − b\u0302 = (-1.2, 2.4).\nb\u0302 is the point on the line');
    expect(shown.html).toContain('>w</text>');
  });

  it('a cosine: the components of Fv, on a height that stays', () => {
    const at = (value: number) => show({ type: 'cosine', term: 3, value });
    // cos(3π/16), cos(9π/16), cos(15π/16), …
    expect(at(1).seen).toContain('x ≈ (0.831, -0.195, -0.981, -0.556, 0.556, 0.981, 0.195, -0.831)');
    expect(at(1).html).toContain('\\cos\\frac{(2k+1) \\cdot 3\\pi}{16}');
    const range = (html: string) => /y ∈ [^<]*/.exec(html)?.[0];
    expect(range(at(2).html)).toBe(range(at(0).html));
    expect(show({ type: 'cosine', term: 0, value: 0.5 }).seen).toContain('x = (0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5)');
  });

  it('tell above the picture what it shows, once', () => {
    const goal = 'Try to move v so that v and Av lie on the same line';
    const { seen, label } = show(EIGEN);
    expect(seen).toMatch(/^The matrix A takes the vector v to Av\. Try to move v so that/);
    expect(label).not.toContain('takes the vector');
    expect(show({ ...EIGEN, fixedVectors: true }).seen).not.toContain(goal);
    const own = show({ ...EIGEN, intro: { en: 'Move v.', sv: 'Flytta v.' } }, 'sv');
    expect(own.heard).toMatch(/^Matrisen A gör om vektorn v till Av\. Flytta v\./);
    expect(own.heard + own.label).not.toContain('Försök flytta');
    for (const [widget, text] of [[{ type: 'transform', matrix: [[1, 0], [0, 1]] }, 'Den streckade kvadraten'], [{ type: 'combination', vectors: [[1, 0], [0, 1]] }, 'Vektorerna v och w'], [{ type: 'projection', vector: [1, 0], onto: [[0, 1]] }, 'Vektorn b och'], [{ type: 'fourier', values: [1, 2, 3] }, 'Summa av cosinustermer: 1 av 3']] as const) {
      const shown = show(widget, 'sv');
      expect(count(shown.seen, text)).toBe(1);
      expect(shown.label).not.toContain(text);
    }
  });

  it('leave out what the text has not come to yet, when asked to', () => {
    const vectors = [[1, 2], [-2, -4]];
    for (const locale of ['en', 'sv'] as const) {
      const span = show({ type: 'combination', vectors, hideSpan: true, fixedVectors: true }, locale);
      expect(span.seen + span.heard + span.label).not.toMatch(/span|depend|same line|hölje|beroende|samma linje/);
      const area = show({ type: 'transform', matrix: [[0, 1], [1, 0]], hideArea: true }, locale);
      expect(area.seen + area.heard + area.label).not.toMatch(/[Dd]eterminant|[Aa]rea|arean|mirror|spegl/);
      expect(area.announced).toMatch(/\(0[,;] 1\) → \(1[,;] 0\)\.$/);
    }
    expect(show({ type: 'combination', vectors }).announced).toContain('linearly dependent');
  });

  it('a graph says above it what to do, in the language of the page', () => {
    const graph = { type: 'graph', fn: 'x', intro: { en: 'Change a.', sv: 'Ändra a.' } };
    expect([show(graph).seen, show(graph, 'sv').seen].map((text) => text.slice(0, 9))).toEqual(['Change a.', 'Ändra a.x']);
  });

  it('a transform tells the change of area, and a matrix looks as before', () => {
    const matrix = [[2, 1], [0, 1]];
    expect(show({ type: 'transform', matrix }).announced).toMatch(/Determinant: 2\.\nEvery area is multiplied by 2\.$/);
    const plain = show({ type: 'matrix', matrix });
    expect(plain.announced).toMatch(/Determinant: 2\.$/);
    expect(plain.html).not.toContain('qm-widget-hint');
  });
});

describe('markPlaces', () => {
  it('puts arrowheads at one edge side by side, in the order of the legend, and leaves every other mark at x', () => {
    expect(markPlaces(300, [-50, 100, undefined, -9000, -20])).toEqual([276, 300, 300, 300, 324]);
    expect(markPlaces(300, [-50, 500])).toEqual([300, 300]);
  });

  it('keeps them in the picture at the left and the right end', () => {
    expect(markPlaces(0, [-50, -50, -50, -50])).toEqual([0, 24, 48, 72]);
    expect(markPlaces(600, [500, 500, 500])).toEqual([552, 576, 600]);
    expect([markPlaces(0, [-50]), markPlaces(600, [500])]).toEqual([[0], [600]]);
  });
});

describe('a graph as it is drawn', () => {
  const drawn = (html: string) => ({
    // The curves, without the arrowheads.
    curves: [...html.matchAll(/<path d="([^"]*)"[^>]*vector-effect[^>]*>/g)].map((m) => m[1]),
    dots: [...html.matchAll(/<circle cx="([^"]*)" cy="([^"]*)" r="8"[^>]*?(?: class="([^"]*)")?>/g)].map((m) => [Number(m[1]), Number(m[2]), m[3]]),
    arrows: [...html.matchAll(/<path d="M(\S+) (\S+)L[^"]*Z"[^>]*?(?: class="([^"]*)")?>/g)].map((m) => [Number(m[1]), Number(m[2]), m[3]]),
    legend: [...html.matchAll(/<li>.*?<span>([^<]*)<\/span><\/li>/g)].map((m) => m[1]),
  });

  it('with one curve: its path and name, and no legend, mark or value', () => {
    const { html, label, seen, heard, announced } = show({ type: 'graph', fn: 'x', xMin: 0, xMax: 1, caption: 'A line' });
    const { curves, ...rest } = drawn(html);
    expect(curves).toEqual([plotPath(compile('x', ['x']), 0, 1, {}).d]);
    expect(rest).toEqual({ dots: [], arrows: [], legend: [] });
    expect([label, announced, seen]).toEqual(['Graph of y = x', '', 'A line']);
    expect(heard).toBe('x ∈ [0, 1], y ∈ [0, 1]A line');
    expect(html).not.toContain('<input');
  });

  it('keeps the height that the author chose', () => {
    const { curves, legend } = drawn(show({ type: 'graph', fn: '3*x', xMin: -4, xMax: 4, yMin: -4, yMax: 4 }).html);
    expect(show({ type: 'graph', fn: '3*x', xMin: -4, xMax: 4, yMin: -4, yMax: 4 }).heard).toContain('y ∈ [-4, 4]');
    expect([curves, legend]).toEqual([plotPaths([compile('3*x', ['x'])], -4, 4, {}, [], [-4, 4]).paths, []]);
  });

  it('with three curves: three patterns, and a legend in the same order', () => {
    const { html, label, announced } = show({ type: 'graph', fn: 'x^2', curves: [{ fn: '-x', label: 'g' }, { fn: '20' }] }, 'sv');
    const { curves, ...rest } = drawn(html);
    expect(curves).toEqual(plotPaths(['x^2', '-x', '20'].map((fn) => compile(fn, ['x'])), -5, 5, {}).paths);
    expect(rest).toEqual({ dots: [], arrows: [], legend: ['x^2', 'g', '20'] });
    for (const name of ['qm-widget-curve-2', 'qm-widget-curve-3']) expect(html.split(`class="${name}"`)).toHaveLength(3);
    expect([label, announced]).toEqual(['Grafer för x^2; g; 20', '']);
  });

  it('with a point: a dot on a curve in the picture, and an arrowhead for each curve beyond the edge', () => {
    const widget = { type: 'graph', fn: 'sin(x)', at: 5, curves: [{ fn: 'exp(5*x)' }, { fn: 'ln(-x)' }, { fn: 'exp(7*x)' }] };
    const { html, label, announced } = show(widget);
    const { dots, arrows, legend } = drawn(html);
    expect(dots).toEqual([[600, expect.any(Number), undefined]]);
    expect(arrows).toEqual([[576, -8, 'qm-widget-curve-2'], [600, -8, 'qm-widget-curve-4']]);
    expect(legend).toEqual(['sin(x)', 'exp(5*x)', 'ln(-x)', 'exp(7*x)']);
    expect(announced).toMatch(/^x = 5\.\nsin\(x\): -0\.959\.\nexp\(5\*x\): .* \(outside the picture\)\.\nln\(-x\): no value\.\nexp\(7\*x\): .* \(outside the picture\)\.$/);
    expect(label).toBe(`Graphs of sin(x); exp(5*x); ln(-x); exp(7*x). ${announced}`);
    expect(drawn(show({ ...widget, at: 0 }).html).arrows).toEqual([]);
  });

  it('with a point at a root, a tangent and an area beside a pole', () => {
    const root = { type: 'graph', fn: '(x-0.7)^(1/5)', at: 0.7 };
    expect(show({ ...root, curves: [{ fn: 'x' }] }).announced).toBe('x = 0.7.\n(x-0.7)^(1/5): 0.\nx: 0.7.');
    // Alone, the picture starts at the first sample with a value, 0.5 above the root.
    expect(show(root, 'sv').announced).toBe('x = 0,7.\n(x-0.7)^(1/5): 0 (utanför bilden).');
    for (const type of ['tangent', 'area']) expect(drawn(show({ type, fn: 'ln(abs(x-0.013))' }).html).curves[0]?.match(/M/g)).toHaveLength(2);
  });
});

describe('sliderStops', () => {
  it('visits both ends, 0, round values and the start', () => {
    const stops = sliderStops(-3.14, 3.14, 1.57);
    expect([stops[0], stops.at(-1)]).toEqual([-3.14, 3.14]);
    for (const x of [0, 1, -0.3, 1.57]) expect(stops).toContain(x);
    expect(sliderStops(0, 1000, 0)).toHaveLength(101);
    expect(stops).toEqual([...new Set(stops)].sort((a, b) => a - b));
  });
});

describe('widgetKey', () => {
  const key = (raw: unknown) => {
    const result = parseWidget(raw);
    return result.ok ? widgetKey(result.widget) : undefined;
  };
  it('changes with the definition, but never for steps', () => {
    expect(key({ type: 'tangent', fn: 'x', at: 1 })).not.toBe(key({ type: 'tangent', fn: 'x', at: 2 }));
    expect(key({ type: 'steps', steps: ['a', 'b'] })).toBe(key({ type: 'steps', steps: ['a', 'c'] }));
  });
});

describe('axisAt', () => {
  it('places zero inside the range and omits it outside', () => {
    expect(axisAt(-1, 1, 100, false)).toBe(50);
    expect(axisAt(0, 4, 100, true)).toBe(100);
    expect(axisAt(1, 2, 100, false)).toBeUndefined();
  });
});

describe('surfaceLines', () => {
  it('draws grid rows and columns, breaking at undefined heights', () => {
    expect(surfaceLines(compile('x*y', ['x', 'y']), 2, 0.5)).toHaveLength(50);
    expect(surfaceLines(compile('sqrt(x)', ['x', 'y']), 2, 0).length).toBeGreaterThan(0);
    expect(surfaceLines(compile('sqrt(-1)', ['x', 'y']), 2, 0)).toEqual([]);
  });
});

describe('splitBody', () => {
  const html = renderMarkdown('Intro\n\n{{widget:1}}\n\nMiddle\n\n{{widget:7}}\n\n{{widget:1}}\n\nEnd');

  it('puts named widgets in place, drops unknown or repeated ones, and appends the rest', () => {
    const parts = splitBody(html, 2);
    expect(parts.map((p) => ('widget' in p ? p.widget : p.html.replace(/<\/?p>|\n/g, '')))).toEqual(['Intro', 1, 'Middle', 'End', 0]);
  });

  it('leaves a body without widgets whole', () => {
    expect(splitBody('<p>a</p>\n', 0)).toEqual([{ html: '<p>a</p>\n' }]);
  });
});
