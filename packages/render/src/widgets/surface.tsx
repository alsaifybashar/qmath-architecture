'use client';

import { useEffect, useId, useMemo, useState } from 'react';
import { compile } from '../expr.js';
import { renderMessages, type RenderLocale } from '../messages.js';
import type { SurfaceWidget } from './registry.js';
import { SURFACE, surfaceLines } from './compute.js';
import { Caption } from './caption.js';
import { Track, ValueLabel } from './plot.js';

/** z = f(x, y) as a wireframe the student can turn by hand or set spinning. */
export default function Surface({ widget, locale }: { widget: SurfaceWidget; locale: RenderLocale }) {
  const m = renderMessages(locale);
  const f = useMemo(() => compile(widget.fn, ['x', 'y']), [widget.fn]);
  const [degrees, setDegrees] = useState(30);
  const [playing, setPlaying] = useState(false);
  const lines = useMemo(() => surfaceLines(f, widget.range, (degrees * Math.PI) / 180), [f, widget.range, degrees]);
  const id = useId();
  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      setDegrees((d) => (d + 1) % 360);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);
  return (
    <figure className="qm-widget">
      <svg viewBox={`0 0 ${SURFACE.size} ${SURFACE.size}`} role="img" aria-label={m.surfaceOf(widget.fn)} className="qm-widget-plane">
        {lines.map((points, i) => (
          <polyline key={i} points={points} className="qm-widget-curve qm-widget-mesh" />
        ))}
      </svg>
      <p className="qm-widget-control">
        <ValueLabel htmlFor={`${id}-angle`} name={`${m.rotate}: `} room="359°">
          {degrees}°
        </ValueLabel>
        <Track id={`${id}-angle`} min={0} max={359} value={degrees} onChange={(e) => setDegrees(Number(e.target.value))} />
        <button type="button" onClick={() => setPlaying((p) => !p)} aria-pressed={playing}>
          {playing ? m.pause : m.play}
        </button>
      </p>
      <Caption text={widget.caption} />
    </figure>
  );
}
