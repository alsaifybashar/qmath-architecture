'use client';

import { useMemo, useState } from 'react';
import { compile, compileExact } from '../expr.js';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import { curveNames, type GraphWidget } from './registry.js';
import { isInside, markPlaces, plotPaths } from './compute.js';
import { describeValues, longest, roomFor } from './describe.js';
import { CURVES, Legend, LINE, Mark, Plot, Slider, StepSlider, Values } from './plot.js';
import { Caption } from './caption.js';

/**
 * y = f(x), alone or with up to three more curves, with optional parameter sliders and a point that reads the values;
 * recomputed in the browser on every slider move (FR-LRN-02).
 */
export default function Graph({ widget, locale }: { widget: GraphWidget; locale: RenderLocale }) {
  const sliders = useMemo(() => widget.sliders ?? [], [widget]);
  const [fs, exact] = useMemo(() => {
    const variables = ['x', ...sliders.map((s) => s.name)];
    const formulas = [widget, ...(widget.curves ?? [])].map(({ fn }) => fn);
    return [formulas.map((fn) => compile(fn, variables)), formulas.map((fn) => compileExact(fn, variables))];
  }, [widget, sliders]);
  const [params, setParams] = useState(() => Object.fromEntries(sliders.map((s) => [s.name, s.value ?? s.min])));
  const [x, setX] = useState(widget.at);
  const { xMin, xMax, yMin, yMax } = widget;
  const { paths: [d = '', ...more], ...box } = useMemo(() => plotPaths(fs, xMin, xMax, params, [], yMin === undefined || yMax === undefined ? undefined : [yMin, yMax]), [fs, xMin, xMax, yMin, yMax, params]);
  const m = renderMessages(locale);
  const names = curveNames(widget);
  const isPlain = names.length === 1 && x === undefined;
  const title = names.length === 1 ? m.graphOf(widget.fn) : m.graphsOf(names.join('; '));
  const values = x === undefined ? [] : exact.map((f) => f({ ...params, x }));
  const heights = values.map((y) => (y === undefined ? undefined : box.sy(y)));
  const places = x === undefined ? [] : markPlaces(box.sx(x), heights);
  const inside = (y: number) => isInside(box.sy(y));
  const describe = (at: number, format: typeof formatNumber) => describeValues(at, names.map((name, i) => ({ name, y: values[i] })), inside, locale, format);
  const texts = x === undefined ? undefined : { seen: describe(x, formatNumber), said: describe(x, sayNumber) };
  return (
    <figure className="qm-widget">
      {widget.intro === undefined ? null : <p>{widget.intro[locale]}</p>}
      <Plot
        plot={{ d, ...box }}
        xMin={xMin}
        xMax={xMax}
        isMoving={sliders.length > 0 && yMin === undefined}
        label={texts === undefined ? title : `${title}. ${texts.said}`}
        locale={locale}
        lines={more.map((path, i) => <path key={i} d={path} strokeWidth={2.5} {...LINE} {...CURVES[i + 1]} />)}
      >
        {places.map((place, i) => (heights[i] === undefined ? null : <Mark key={i} x={place} y={heights[i]} className={CURVES[i]?.className} />))}
      </Plot>
      {more.length > 0 ? <Legend names={names} /> : null}
      <div className="qm-widget-sliders">
        {sliders.map((s) => {
          const value = params[s.name] ?? s.min;
          // Alone, a graph shows every digit; only a number such as 1e-7 needs words then.
          const textOf = (n: number) => (isPlain ? String(n) : formatNumber(n, locale, 0));
          const plain = isPlain ? String(value) : undefined;
          const step = s.step ?? (s.max - s.min) / 100;
          return (
            <StepSlider
              key={s.name}
              name={s.name}
              text={textOf(value)}
              said={plain?.includes('e') === false ? plain : sayNumber(value, locale, 0)}
              min={s.min}
              max={s.max}
              step={step}
              room={longest([1, 2, 3].map((steps) => textOf(Number((s.min + steps * step).toPrecision(12)))))}
              value={value}
              onChange={(next) => setParams((p) => ({ ...p, [s.name]: next }))}
            />
          );
        })}
        {x === undefined ? null : <Slider name="x" locale={locale} noise={0} min={xMin} max={xMax} value={x} onChange={setX} />}
      </div>
      {texts === undefined ? null : <Values {...texts} room={roomFor.values(names, locale)} />}
      <Caption text={widget.caption} />
    </figure>
  );
}
