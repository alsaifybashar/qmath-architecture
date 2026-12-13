'use client';

import { lazy, Suspense, useMemo, type ComponentType } from 'react';
import { renderMarkdown } from './markdown.js';
import { renderMessages, type RenderLocale } from './messages.js';
import { parseWidget, type Widget } from './widgets/registry.js';

// Each widget type is its own chunk, fetched only when a lesson uses it.
const COMPONENTS: { [T in Widget['type']]: ComponentType<{ widget: Extract<Widget, { type: T }>; locale: RenderLocale }> } = {
  graph: lazy(() => import('./widgets/graph.js')),
  surface: lazy(() => import('./widgets/surface.js')),
  steps: lazy(() => import('./widgets/steps.js')),
};

const PLACEHOLDER = /<p>\{\{widget:(\d+)\}\}<\/p>\n?/;

export type BodyPart = { html: string } | { widget: number };

/**
 * Splits rendered lesson HTML at widget placeholders: a paragraph that is only `{{widget:N}}` shows `widgets[N]`
 * there. Widgets no placeholder names follow the text, in order; a placeholder for a missing widget is dropped.
 */
export function splitBody(html: string, widgetCount: number): BodyPart[] {
  const parts: BodyPart[] = [];
  const placed = new Set<number>();
  const pieces = html.split(PLACEHOLDER);
  pieces.forEach((piece, i) => {
    if (i % 2 === 0) {
      if (piece !== '') parts.push({ html: piece });
      return;
    }
    const index = Number(piece);
    if (index >= widgetCount || placed.has(index)) return;
    placed.add(index);
    parts.push({ widget: index });
  });
  for (let index = 0; index < widgetCount; index++) if (!placed.has(index)) parts.push({ widget: index });
  return parts;
}

function WidgetSlot({ raw, locale, preview }: { raw: unknown; locale: RenderLocale; preview: boolean }) {
  const m = renderMessages(locale);
  const parsed = parseWidget(raw);
  if (!parsed.ok) {
    return (
      <div role="note" className="qm-notice">
        <p>{m.unavailable}</p>
        {preview ? (
          <ul>
            {parsed.errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        ) : null}
      </div>
    );
  }
  const Component = COMPONENTS[parsed.widget.type] as ComponentType<{ widget: Widget; locale: RenderLocale }>;
  return (
    <Suspense fallback={<p role="status">{m.loading}</p>}>
      <Component widget={parsed.widget} locale={locale} />
    </Suspense>
  );
}

/**
 * A lesson body: sanitised Markdown with KaTeX, and its widgets. The student app and the admin CMS preview both use it;
 * `preview` also lists why a widget was refused.
 */
export function LessonBody({ markdown, widgets = [], locale, preview = false }: { markdown: string; widgets?: readonly unknown[]; locale: RenderLocale; preview?: boolean }) {
  const parts = useMemo(() => splitBody(renderMarkdown(markdown), widgets.length), [markdown, widgets.length]);
  return (
    <div className="qm-lesson-body">
      {parts.map((part, i) =>
        'html' in part ? <div key={i} dangerouslySetInnerHTML={{ __html: part.html }} /> : <WidgetSlot key={i} raw={widgets[part.widget]} locale={locale} preview={preview} />,
      )}
    </div>
  );
}
