'use client';

import { lazy, Suspense, useMemo, type ComponentType } from 'react';
import { renderMarkdown } from './markdown.js';
import { renderMessages, type RenderLocale } from './messages.js';
import { splitBody } from './split-body.js';
import { parseWidget, type Widget } from './widgets/registry.js';

// Each widget type is its own chunk, fetched only when a lesson uses it.
const COMPONENTS: { [T in Widget['type']]: ComponentType<{ widget: Extract<Widget, { type: T }>; locale: RenderLocale }> } = {
  graph: lazy(() => import('./widgets/graph.js')),
  surface: lazy(() => import('./widgets/surface.js')),
  tangent: lazy(() => import('./widgets/tangent.js')),
  area: lazy(() => import('./widgets/area.js')),
  matrix: lazy(() => import('./widgets/matrix.js')),
  steps: lazy(() => import('./widgets/steps.js')),
};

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
      {/* The key restarts a widget whose definition the author changes in the preview. */}
      <Component key={JSON.stringify(raw)} widget={parsed.widget} locale={locale} />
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
