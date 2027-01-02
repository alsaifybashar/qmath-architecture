'use client';

import { useState } from 'react';
import { formatNumber, renderMessages, sayNumber, type RenderLocale } from '../messages.js';
import type { ColourWidget } from './registry.js';
import { Caption } from './caption.js';
import { onScreen, toRgb, toYcbcr, type Colour as Point } from './colour.js';
import { describeColour } from './describe.js';
import { Sides } from './plane.js';
import { StepSlider, Values } from './plot.js';

const MODELS = {
  rgb: [['R', 0, 255, 1], ['G', 0, 255, 1], ['B', 0, 255, 1]],
  ycbcr: [['Y', 0, 255, 1], ['Cb', -127.5, 127.5, 0.5], ['Cr', -127.5, 127.5, 0.5]],
} as const;

/** One colour and its coordinates in RGB, in YCbCr or in both; with both, also what the luminance alone shows. */
export default function Colour({ widget, locale }: { widget: ColourWidget; locale: RenderLocale }) {
  const { models } = widget;
  const [[model, at], setAt] = useState<readonly [keyof typeof MODELS, Point]>([models[0] ?? 'rgb', widget.at]);
  const m = renderMessages(locale);
  const rgb = model === 'rgb' ? at : toRgb(at);
  const inBoth = { rgb, ycbcr: model === 'ycbcr' ? at : toYcbcr(at) };
  const text = (format: typeof formatNumber) => describeColour(models, inBoth, locale, format);
  const said = text(sayNumber);
  const hasBoth = models.length > 1;
  return (
    <figure className="qm-widget">
      <p>{widget.intro?.[locale] ?? (hasBoth ? m.colourBoth : m.colourOf)}</p>
      <Sides
        picture={
          <div className="qm-widget-stage">
            <svg viewBox="0 0 400 200" role="img" aria-label={said}>
              <rect x={1} y={1} width={398} height={198} rx={12} fill={onScreen(rgb)} stroke="currentColor" strokeOpacity={0.4} />
              {hasBoth ? <path d="M200 1h187a12 12 0 0 1 12 12v174a12 12 0 0 1-12 12H200z" fill={onScreen(toRgb([inBoth.ycbcr[0], 0, 0]))} /> : null}
            </svg>
          </div>
        }
        result={<Values seen={text(formatNumber)} said={said} room={describeColour(models, { rgb: [-188.8, 388.8, 388.8], ycbcr: [188.8, -188.8, -188.8] }, locale)} />}
      >
        <div className="qm-widget-sliders">
          {models.flatMap((one) =>
            MODELS[one].map(([name, min, max, step], i) => {
              const value = inBoth[one][i] ?? 0;
              return <StepSlider key={name} name={name} text={formatNumber(Math.round(value * 10) / 10, locale)} room={formatNumber(-188.8, locale)} min={min} max={max} step={step} value={Math.min(max, Math.max(min, value))} onChange={(to) => setAt([one, inBoth[one].map((old, j) => (i === j ? to : old)) as [number, number, number]])} />;
            }),
          )}
        </div>
      </Sides>
      <Caption text={widget.caption} />
    </figure>
  );
}
