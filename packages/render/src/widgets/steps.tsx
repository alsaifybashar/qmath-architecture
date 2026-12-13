'use client';

import { useState } from 'react';
import { renderMarkdown } from '../markdown.js';
import { renderMessages, type RenderLocale } from '../messages.js';
import type { StepsWidget } from './registry.js';
import { Caption } from './caption.js';

/** A worked solution revealed one step at a time. */
export default function Steps({ widget, locale }: { widget: StepsWidget; locale: RenderLocale }) {
  const m = renderMessages(locale);
  const total = widget.steps.length;
  const [shown, setShown] = useState(1);
  return (
    <figure className="qm-widget">
      <ol className="qm-widget-steps" aria-live="polite">
        {widget.steps.slice(0, shown).map((step, i) => (
          <li key={i} dangerouslySetInnerHTML={{ __html: renderMarkdown(step) }} />
        ))}
      </ol>
      <p className="qm-widget-control">
        <span>{m.stepOf(shown, total)}</span>
        <button type="button" onClick={() => setShown((n) => n + 1)} disabled={shown >= total}>
          {m.nextStep}
        </button>
        <button type="button" onClick={() => setShown(total)} disabled={shown >= total}>
          {m.showAll}
        </button>
        <button type="button" onClick={() => setShown(1)} disabled={shown === 1}>
          {m.reset}
        </button>
      </p>
      <Caption text={widget.caption} />
    </figure>
  );
}
