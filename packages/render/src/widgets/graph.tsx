'use client';

import { useMemo, useState } from 'react';
import { compile } from '../expr.js';
import { renderMessages, type RenderLocale } from '../messages.js';
import type { GraphWidget } from './registry.js';
import { plotPath } from './compute.js';
import { Plot, StepSlider } from './plot.js';
import { Caption } from './caption.js';

/** y = f(x) with optional parameter sliders; recomputed in the browser on every slider move (FR-LRN-02). */
export default function Graph({ widget, locale }: { widget: GraphWidget; locale: RenderLocale }) {
  const sliders = useMemo(() => widget.sliders ?? [], [widget]);
  const f = useMemo(() => compile(widget.fn, ['x', ...sliders.map((s) => s.name)]), [widget.fn, sliders]);
  const [params, setParams] = useState(() => Object.fromEntries(sliders.map((s) => [s.name, s.value ?? s.min])));
  const plot = useMemo(() => plotPath(f, widget.xMin, widget.xMax, params), [f, widget.xMin, widget.xMax, params]);
  return (
    <figure className="qm-widget">
      <Plot plot={plot} xMin={widget.xMin} xMax={widget.xMax} label={renderMessages(locale).graphOf(widget.fn)} locale={locale} />
      {sliders.map((s) => (
        <StepSlider
          key={s.name}
          name={s.name}
          text={String(params[s.name])}
          min={s.min}
          max={s.max}
          step={s.step ?? (s.max - s.min) / 100}
          value={params[s.name] ?? s.min}
          onChange={(value) => setParams((p) => ({ ...p, [s.name]: value }))}
        />
      ))}
      <Caption text={widget.caption} />
    </figure>
  );
}
