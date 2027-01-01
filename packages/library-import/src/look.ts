import type { Element } from '@xmldom/xmldom';

const CARD = '#f6f7fc';
const INK = '#1e2335';
const AXIS = '#414a68';
const FRAME = '#c3cbdf';
const LIGHT = '#838daa';
const GRID = '#d5dbea';

/** Lines and arrows. A colour that is not here is an error, here and in the next list. */
const LINES: Record<string, string> = {
  black: INK,
  currentColor: INK,
  '#333': '#333b55',
  '#555': '#333b55',
  '#777': '#626c8a',
  '#808080': '#626c8a',
  gray: LIGHT,
  '#999999': '#717b99',
  '#aaa': LIGHT,
  '#b3b3b3': LIGHT,
  '#bbb': '#b9c2d8',
  '#ccc': GRID,
  '#cccccc': GRID,
  lightgray: GRID,
  '#e6e6e6': '#e3e7f2',
  white: CARD,
  blue: '#2f5bea',
  '#8080ff': '#6a86ee',
  red: '#d63a50',
  orange: '#b85c00',
  magenta: '#9c1d87',
};

const AREAS: Record<string, string> = {
  black: INK,
  currentColor: INK,
  '#777': '#626c8a',
  '#808080': '#626c8a',
  '#aaa': '#a5adc2',
  '#b3b3b3': '#afb6c9',
  '#bbb': '#bcc2d2',
  '#c7c7c7': '#c6cbd9',
  '#ccc': '#cfd4e0',
  '#cccccc': '#cfd4e0',
  '#d9d9d9': '#dadee8',
  '#ddd': '#dfe3ec',
  '#e5e5e5': '#e7eaf1',
  white: CARD,
  blue: '#2f5bea',
  '#8080ff': '#9bb0f5',
  lightblue: '#98b3f8',
  '#ccccff': '#b9c9fa',
  red: '#d63a50',
  '#ff8080': '#ec94a3',
  '#f77': '#ec94a3',
  orange: '#b85c00',
  yellow: '#f7dc3c',
};

/** How much an arrow grows. Its tip stays where it is. */
const ARROW = 1.25;

const isAxis = (id: string) => /-ax[ei]s(?:-\w+)?$/.test(id);
const round = (n: number) => String(Number(n.toFixed(3)));

function corners(d: string): string {
  const points = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => `${Number(m[1])} ${Number(m[2])}`);
  return [...new Set(points)].sort().join();
}

/** The look of Formla for a drawing of the author: our colours, softer axes and frames, clearer arrows. Nothing else changes. */
export function restyle(root: Element): void {
  const [clip] = root.getElementsByTagName('clipPath');
  const box = clip?.getElementsByTagName('rect')[0];
  const [x = 0, y = 0, w = 0, h = 0] = ['x', 'y', 'width', 'height'].map((name) => Number(box?.getAttribute(name)));
  const edge = corners(`${x} ${y} ${x + w} ${y} ${x} ${y + h} ${x + w} ${y + h}`);
  // A line around the whole picture that the author did not name; what he named, such as a heated plate, is part of the mathematics.
  const isFrame = (el: Element) =>
    /-__(?:path|use)-\d+$/.test(el.getAttribute('id') ?? '') &&
    el.getAttribute('fill') === 'none' &&
    (el.tagName === 'use' ? /-border$/.test(el.getAttribute('href') ?? '') : corners(el.getAttribute('d') ?? '') === edge);

  const visit = (el: Element, inAxes: boolean, inHead: boolean) => {
    const axis = inAxes || isAxis(el.getAttribute('id') ?? '');
    const head = inHead || el.tagName === 'marker';
    const colour = (kind: string, value: string): string => {
      if (value === 'none') return value;
      if (kind === 'stroke' && value === 'black' && axis) return AXIS;
      if (kind === 'stroke' && value === 'black' && isFrame(el)) return FRAME;
      // The author's grids have no name of their own. A pale line with a name is a thing in the drawing, such as the span of a vector.
      if (kind === 'stroke' && value === '#ccc' && el.tagName === 'line' && !/-__line-/.test(el.getAttribute('id') ?? '')) return LIGHT;
      const ours = (kind === 'stroke' || head ? LINES : AREAS)[value];
      if (ours === undefined) throw new Error(`SVG: the ${kind} colour ${value} is not known`);
      return ours;
    };
    const width = el.getAttribute('stroke-width');
    if (width === '2' && axis && el.getAttribute('stroke') === 'black') el.setAttribute('stroke-width', '1.5');
    if (width === '3' && el.hasAttribute('marker-end')) el.setAttribute('stroke-width', round(3 * ARROW));
    for (const kind of ['stroke', 'fill']) {
      const value = el.getAttribute(kind);
      if (value) el.setAttribute(kind, colour(kind, value));
    }
    const style = el.getAttribute('style');
    if (style) el.setAttribute('style', style.replaceAll(/(?<=^|;)(\s*(stroke|fill)\s*:\s*)([^;]+)/g, (_, name: string, kind: string, value: string) => name + colour(kind, value.trim())));

    // A head in the middle of a line stands close to a number.
    if (el.tagName === 'marker' && !/-arrow-head-mid-/.test(el.getAttribute('id') ?? '')) {
      const [mw = 0, mh = 0, ref = 0] = ['markerWidth', 'markerHeight', 'refX'].map((name) => Number(el.getAttribute(name)));
      const start = /-arrow-head-start-/.test(el.getAttribute('id') ?? '');
      el.setAttribute('viewBox', `0 0 ${mw} ${mh}`);
      el.setAttribute('markerWidth', round(mw * ARROW));
      el.setAttribute('markerHeight', round(mh * ARROW));
      el.setAttribute('refX', round(start ? ref / ARROW : mw - (mw - ref) / ARROW));
    }
    for (const child of [...el.childNodes]) if (child.nodeType === 1) visit(child as Element, axis, head);
  };
  visit(root, false, false);
  const style = root.getAttribute('style')?.replace(/;?\s*$/, '; ') ?? '';
  root.setAttribute('style', `${style}background: ${CARD}`);
  // For text and shapes that name no colour.
  if (!root.hasAttribute('fill')) root.setAttribute('fill', INK);
}
