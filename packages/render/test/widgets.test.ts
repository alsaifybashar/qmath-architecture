import { describe, expect, it } from 'vitest';
import { compile } from '../src/expr.js';
import { splitBody } from '../src/split-body.js';
import { renderMarkdown } from '../src/markdown.js';
import { formatNumber } from '../src/messages.js';
import { applyMatrix, arrowPath, axisAt, determinant, matrixView, midpointSum, plotPath, sliderStep, slopeAt, surfaceLines } from '../src/widgets/compute.js';
import { describeArea, describeMatrix, describeTangent } from '../src/widgets/describe.js';
import { parseWidget } from '../src/widgets/registry.js';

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
  ])('%s at %d has slope %d', (fn, x, slope) => expect(slopeAt(compile(fn, ['x']), x, 10)).toBeCloseTo(slope, 4));

  it.each([['abs(x)', 0], ['1/x', 0], ['sqrt(x)', 0], ['sqrt(abs(x))', 0], ['floor(x)', 1], ['ln(x)', -1]])('%s at %d has none', (fn, x) =>
    expect(slopeAt(compile(fn, ['x']), x, 10)).toBeUndefined(),
  );
});

describe('midpointSum', () => {
  it('adds the rectangles, below the axis as negative, and closes in on the integral', () => {
    const square = compile('x^2', ['x']);
    expect(midpointSum(square, 0, 2, 2)).toEqual({ sum: 2.5, bars: [{ x: 0, height: 0.25 }, { x: 1, height: 2.25 }] });
    expect(midpointSum(square, 0, 2, 100).sum).toBeCloseTo(8 / 3, 3);
    expect(midpointSum(compile('x', ['x']), -2, 0, 4).sum).toBe(-2);
    expect(midpointSum(square, 1, 1, 4).sum).toBe(0);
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
    expect([1.99999999, 1e-12, -0, 1000.5, 0.000412].map((n) => formatNumber(n, 'en'))).toEqual(['2', '0', '0', '1000.5', '0.000412']);
  });
});

describe('sliderStep', () => {
  it('reaches round values', () => {
    expect(sliderStep(-5, 5)).toBe(0.1);
    expect(sliderStep(0, 1)).toBe(0.01);
    expect(sliderStep(0, 1000)).toBe(10);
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
