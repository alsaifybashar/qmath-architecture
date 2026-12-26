import { describe, expect, it } from 'vitest';
import { compile } from '../src/expr.js';
import { splitBody } from '../src/split-body.js';
import { renderMarkdown } from '../src/markdown.js';
import { formatNumber } from '../src/messages.js';
import { applyMatrix, arrowPath, axisAt, determinant, matrixView, midpointSum, plotPath, sliderStops, slopeAt, surfaceLines, tipLabels } from '../src/widgets/compute.js';
import { describeArea, describeMatrix, describeTangent } from '../src/widgets/describe.js';
import { parseWidget, widgetKey } from '../src/widgets/registry.js';

describe('parseWidget', () => {
  it('accepts each registered type and fills defaults', () => {
    expect(parseWidget({ type: 'graph', fn: 'a*x^2', sliders: [{ name: 'a', min: -2, max: 2 }] })).toMatchObject({ ok: true, widget: { xMin: -5, xMax: 5 } });
    expect(parseWidget({ type: 'surface', fn: 'sin(x)*cos(y)' })).toMatchObject({ ok: true, widget: { range: 3 } });
    expect(parseWidget({ type: 'tangent', fn: 'x^2', at: 1 })).toMatchObject({ ok: true, widget: { xMin: -5, xMax: 5, at: 1 } });
    expect(parseWidget({ type: 'area', fn: 'x^2', from: 0, to: 2 })).toMatchObject({ ok: true, widget: { xMin: -5, xMax: 5, rectangles: 4 } });
    expect(parseWidget({ type: 'matrix', matrix: [[2, 1], [0, 1]] })).toMatchObject({ ok: true, widget: { vectors: [] } });
    expect(parseWidget({ type: 'steps', steps: ['$a$', '$b$'] }).ok).toBe(true);
  });

  it.each([
    [{ type: 'script', src: 'x.js' }, 'type'],
    [{ type: 'graph', fn: 'y*x' }, 'fn: unknown name y'],
    [{ type: 'graph', fn: 'b*x', sliders: [{ name: 'a', min: 0, max: 1 }] }, 'fn: unknown name b'],
    [{ type: 'graph', fn: 'x', xMin: 2, xMax: 1 }, 'xMax'],
    [{ type: 'graph', fn: 'x', sliders: [{ name: 'x', min: 0, max: 1 }] }, 'sliders.0.name'],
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

  it('applies slider parameters', () => {
    expect(plotPath(compile('a*x', ['x', 'a']), 0, 1, { a: 5 }).yMax).toBeCloseTo(5, 0);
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

  it('joins the names of vectors with the same tip and leaves room for each name', () => {
    const tips = [{ name: 'e₁', at: [90, -90] as const }, { name: 'e₂', at: [90, -90] as const }, { name: 'v₁', at: [180, -90] as const }];
    const { labels, margin } = tipLabels(tips, 180);
    expect(labels.map((l) => l.names)).toEqual([['e₁', 'e₂'], ['v₁']]);
    expect(margin).toBeGreaterThanOrEqual(30);
    expect(tipLabels(tips.slice(0, 1), 180).margin).toBe(28);
  });

  it('keeps every label apart and inside the picture', () => {
    const boxes = ({ labels }: ReturnType<typeof tipLabels>) =>
      labels.map(({ names, at: [x, y] }) => ({ left: x < 0 ? x - (33 * names.length - 9) : x, right: x < 0 ? x : x + 33 * names.length - 9, top: y - 16, bottom: y + 4 }));
    const apart = (tips: Parameters<typeof tipLabels>[0]) => {
      const result = tipLabels(tips, 180);
      const edge = 180 + result.margin;
      expect(result.labels.flatMap((l) => l.names).sort()).toEqual(tips.map((t) => t.name).sort());
      boxes(result).forEach((p, i, all) => {
        expect(Math.max(-p.left, p.right, -p.top, p.bottom)).toBeLessThanOrEqual(edge);
        for (const q of all.slice(i + 1)) expect(p.left < q.right && q.left < p.right && p.top < q.bottom && q.top < p.bottom).toBe(false);
      });
      return result;
    };
    // The matrix [[1, 1], [0, 0]] with the vector [1, 0.5].
    const { labels } = apart([{ name: 'e₁', at: [90, 0] }, { name: 'e₂', at: [90, 0] }, { name: 'v₁', at: [135, 0] }]);
    expect(labels).toEqual([{ names: ['e₁', 'e₂'], at: [98, -6] }, { names: ['v₁'], at: [143, -28] }]);

    // [[-2, -3], [-3, -3]] with [1, 0.5]: e₂ has room beside e₁, so it does not move down to the tip of v₁.
    const beside = apart([{ name: 'e₁', at: [-60, 90] }, { name: 'e₂', at: [-90, 90] }, { name: 'v₁', at: [-105, 135] }]);
    expect(beside.labels.map((l) => l.at)).toEqual([[-68, 110], [-98, 110], [-113, 155]]);

    const names = ['e₁', 'e₂', 'v₁', 'v₂', 'v₃', 'v₄'];
    for (const [x, y] of [[180, 180], [-180, 180], [180, -180], [-180, -180], [0, 0]] as const)
      for (const [dx, dy] of [[21, 0], [0, 21], [15, 15], [15, -15], [36, 4]] as const)
        apart(names.map((name, i) => ({ name, at: [x - Math.sign(x || 1) * dx * i, y - Math.sign(y || 1) * dy * i] })));
  });

  it('draws no arrow for a vector sent to zero', () => {
    expect(arrowPath([0, 0], [0, 0])).toBe('');
    expect(arrowPath([0, 0], [50, 0])).toContain('L50.0 0.0');
  });
});

describe('text alternatives', () => {
  it('states the point and the slope, or why there is none', () => {
    expect(describeTangent([1.5, 2.25], 3, 'en')).toBe('Point (1.5, 2.25). Slope of the tangent: 3.');
    expect(describeTangent([1.5, 2.25], 3, 'sv')).toBe('Punkt (1,5; 2,25). Tangentens lutning: 3.');
    expect(describeTangent([0, 0], undefined, 'en')).toBe('Point (0, 0). The slope is not defined here.');
    expect(describeTangent([0, Infinity], undefined, 'sv')).toBe('Kurvan har inget värde i x = 0.');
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
