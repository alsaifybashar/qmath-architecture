'use client';

import { useMemo, useState } from 'react';
import { renderInline } from '../markdown.js';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { RowsWidget } from './registry.js';
import type { Pair } from './compute.js';
import { Caption } from './caption.js';
import { describeRows, fractionText, longest } from './describe.js';
import { through } from './linear.js';
import { Lines, Plane, Sides } from './plane.js';
import { Player, useStory } from './player.js';
import { digits, StepSlider, Values } from './plot.js';
import { fraction, operate, pivotsOf, readFraction, times, valueOf, type Fraction, type Operation, type Rows as Matrix } from './rows.js';
import { momentAt } from './story.js';

const COLOURS = ['qm-widget-vector', 'qm-widget-mark', 'qm-widget-shape'];
/** The slider of c goes in halves from -4 to 4. */
const HALVES = 8;

/** Row operations with exact fractions. With two unknowns each row is also a line, and the lines move with the rows. */
export default function Rows({ widget, locale }: { widget: RowsWidget; locale: RenderLocale }) {
  const { range, right, names } = widget;
  const m = renderMessages(locale);
  const says = widget.story ?? [];
  const story = useStory(says.length);
  const keys = useMemo(() => {
    type Key = { rows: Matrix; op: Operation; pivots: boolean };
    const all: Key[] = [];
    for (const { swap, scale, add, pivots } of widget.story ?? [{}] as NonNullable<RowsWidget['story']>) {
      const op: Operation = { swap, scale: scale && [scale[0], readFraction(scale[1])], add: add && [add[0], readFraction(add[1]), add[2]] };
      const last = all.at(-1);
      all.push({ rows: operate(last?.rows ?? widget.matrix.map((row) => row.map(readFraction)), op), op, pivots: pivots ?? last?.pivots ?? false });
    }
    return all as [Key, ...Key[]];
  }, [widget]);
  const moment = story.isTold ? momentAt(keys, story.at) : undefined;
  const [own, setOwn] = useState<Matrix>(keys[0].rows);
  const [c, setC] = useState(0);
  const part = moment?.part ?? 1;
  const isBetween = part < 1;
  const key = moment?.to;
  const added: Operation = { add: [2, fraction(c, 2), 1] };
  const before = moment ? moment.from.rows : own;
  const rows = moment ? (isBetween ? moment.from.rows : moment.to.rows) : operate(own, added);
  const op = moment ? moment.to.op : added;
  const hasLines = rows[0]?.length === 3 && right === 1;
  const text = (format: typeof formatNumber, at = rows, withPivots = key?.pivots ?? false, isSaid = format === sayNumber) => describeRows(at, names, right, withPivots ? pivotsOf(at) : [], isSaid, locale, format);
  const said = story.heard(text(sayNumber));
  const room = longest(keys.map((one) => text(formatNumber, one.rows, one.pivots)));
  const pivots = key?.pivots && !isBetween ? pivotsOf(rows) : [];
  const change = (to: number) => {
    if (story.isTold) {
      story.leave();
      setOwn(rows);
    }
    setC(to);
  };
  const tex = (n: Fraction) => fractionText(n, locale, formatNumber).replace(/^(-|−)?(.*)\/(.*)$/, '$1\\tfrac{$2}{$3}').replace(',', '{,}');
  /** What stands in a cell while the row changes: what it was and what comes to it. */
  const cell = (i: number, j: number) => {
    const old = before[i]?.[j] ?? [0, 1];
    if (!isBetween) return tex(rows[i]?.[j] ?? old);
    if (op.scale?.[0] === i + 1 && old[0] !== 0) return `${tex(op.scale[1])} \\cdot ${old[0] < 0 ? `(${tex(old)})` : tex(old)}`;
    if (op.add?.[0] !== i + 1) return tex(old);
    const more = times(op.add[1], before[op.add[2] - 1]?.[j] ?? [0, 1]);
    return more[0] === 0 ? tex(old) : `${tex(old)} ${more[0] < 0 ? '-' : '+'} ${tex([Math.abs(more[0]), more[1]])}`;
  };
  const times1 = (n: Fraction) => (valueOf(n) === 1 ? '' : valueOf(n) === -1 ? '−' : n[1] === 1 ? fractionText(n, locale, formatNumber) : `${fractionText(n, locale, formatNumber)}·`);
  const opText = () => {
    const r = (i: number) => `R${digits(i)}`;
    if (op.swap) return `${r(op.swap[0])} ↔ ${r(op.swap[1])}`;
    if (op.scale) return `${r(op.scale[0])} → ${times1(op.scale[1])}${r(op.scale[0])}`;
    if (op.add && op.add[1][0] !== 0) return `${r(op.add[0])} → ${r(op.add[0])} ${op.add[1][0] < 0 ? '−' : '+'} ${times1([Math.abs(op.add[1][0]), op.add[1][1]])}${r(op.add[2])}`;
    return '\u00a0';
  };
  const slide = (i: number) => {
    if (!isBetween || !op.swap) return undefined;
    const [a, b] = op.swap.map((n) => n - 1) as [number, number];
    if (i !== a && i !== b) return undefined;
    // Halfway the two are on top of each other, and perhaps of a row between them.
    return { opacity: Math.abs(1 - 2 * part), transform: `translateY(${100 * part * (i === a ? b - a : a - b)}%)` };
  };
  const target = op.scale?.[0] ?? op.add?.[0];
  const matrix = (
    <div className="qm-widget-rows" aria-hidden="true">
      <p>{opText().replaceAll('-', '−')}</p>
      <div>
        {rows.map((row, i) => (
          <div key={i} style={slide(i)} className={hasLines ? COLOURS[i] : target === i + 1 ? 'qm-widget-vector' : undefined}>
            {row.map((_, j) => (
              <span
                key={j}
                className={`${isBetween && target === i + 1 ? 'qm-widget-changing' : ''} ${j === row.length - right ? 'qm-widget-bar' : ''} ${pivots.some(([a, b]) => a === i && b === j) ? 'qm-widget-pivot' : ''}`}
                dangerouslySetInnerHTML={{ __html: renderInline(`$${cell(i, j)}$`) }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
  /** The equation of a row at this moment: while a multiple of another is added, its line turns around the point they share. */
  const lines = rows.flatMap((row, i) => {
    const [a = 0, b = 0, d = 0] = (before[i] ?? row).map((n, j) => valueOf(n) + (op.add?.[0] === i + 1 && (isBetween || !moment) ? (moment ? part : 1) * valueOf(times(op.add[1], before[op.add[2] - 1]?.[j] ?? [0, 1])) : 0));
    const [x, y, z] = isBetween || !moment ? [a, b, d] : (row.map(valueOf) as [number, number, number]);
    const size = Math.hypot(x, y);
    if (size < 1e-9) return [];
    const near: Pair = [(x * z) / size ** 2, (y * z) / size ** 2];
    const along: Pair = [-y / size, x / size];
    const end = [1, -1].map((side): Pair => [near[0] + side * 0.72 * range * along[0], near[1] + side * 0.72 * range * along[1]]).find(([, up]) => up > 0) ?? near;
    return [{ i, segment: through(near, along, range), end }];
  });
  const values = <Values seen={text(formatNumber)} said={said} room={room} />;
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? (hasLines ? `${m.rowsOf} ${m.rowLines}` : m.rowsOf)}</p>
      <Sides
        picture={
          hasLines ? (
            <Plane
              extent={range}
              locale={locale}
              label={said}
              arrows={lines.map(({ i, end }) => ({ name: `R${digits(i + 1)}`, from: end, to: end, className: COLOURS[i] }))}
              marks={lines.map(({ segment }) => segment)}
            >
              {(svg) =>
                lines.map(({ i, segment }) => (
                  <g key={i} className={COLOURS[i]} strokeWidth={3}>
                    <Lines segments={[segment]} svg={svg} />
                  </g>
                ))
              }
            </Plane>
          ) : (
            matrix
          )
        }
        result={
          <>
            {hasLines ? matrix : null}
            {values}
          </>
        }
      >
        {says.length === 0 ? null : <Player story={story} says={says.map(({ say }) => say)} said={said} locale={locale} />}
        {hasLines ? <StepSlider name="c" text={formatNumber(moment ? 0 : c / 2, locale)} room="−8,8" min={-HALVES} max={HALVES} step={1} value={moment ? 0 : c} onChange={change} /> : null}
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
