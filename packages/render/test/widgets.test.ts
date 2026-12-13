import { describe, expect, it } from 'vitest';
import { compile } from '../src/expr.js';
import { splitBody } from '../src/lesson-body.js';
import { renderMarkdown } from '../src/markdown.js';
import { axisAt, plotPath, surfaceLines } from '../src/widgets/compute.js';
import { parseWidget } from '../src/widgets/registry.js';

describe('parseWidget', () => {
  it('accepts each registered type and fills defaults', () => {
    expect(parseWidget({ type: 'graph', fn: 'a*x^2', sliders: [{ name: 'a', min: -2, max: 2 }] })).toMatchObject({ ok: true, widget: { xMin: -5, xMax: 5 } });
    expect(parseWidget({ type: 'surface', fn: 'sin(x)*cos(y)' })).toMatchObject({ ok: true, widget: { range: 3 } });
    expect(parseWidget({ type: 'steps', steps: ['$a$', '$b$'] }).ok).toBe(true);
  });

  it.each([
    [{ type: 'script', src: 'x.js' }, 'type'],
    [{ type: 'graph', fn: 'y*x' }, 'fn: unknown name y'],
    [{ type: 'graph', fn: 'b*x', sliders: [{ name: 'a', min: 0, max: 1 }] }, 'fn: unknown name b'],
    [{ type: 'graph', fn: 'x', xMin: 2, xMax: 1 }, 'xMax'],
    [{ type: 'graph', fn: 'x', sliders: [{ name: 'x', min: 0, max: 1 }] }, 'sliders.0.name'],
    [{ type: 'surface', fn: 'x*t' }, 'fn'],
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

  it('applies slider parameters', () => {
    expect(plotPath(compile('a*x', ['x', 'a']), 0, 1, { a: 5 }).yMax).toBeCloseTo(5, 0);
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
