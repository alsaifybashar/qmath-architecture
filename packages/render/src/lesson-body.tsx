'use client';

import { lazy, Suspense, useMemo, type ComponentType, type ReactNode } from 'react';
import { renderLesson, renderMarkdown, type LessonHeading } from './markdown.js';
import { renderMessages, type RenderLocale } from './messages.js';
import { splitBody } from './split-body.js';
import { parseWidget, widgetKey, type Widget } from './widgets/registry.js';

// Each widget type is its own chunk, fetched only when a lesson uses it.
const COMPONENTS: { [T in Widget['type']]: ComponentType<{ widget: Extract<Widget, { type: T }>; locale: RenderLocale }> } = {
  graph: lazy(() => import('./widgets/graph.js')),
  surface: lazy(() => import('./widgets/surface.js')),
  tangent: lazy(() => import('./widgets/tangent.js')),
  area: lazy(() => import('./widgets/area.js')),
  matrix: lazy(() => import('./widgets/matrix.js')),
  eigen: lazy(() => import('./widgets/eigen.js')),
  combination: lazy(() => import('./widgets/combination.js')),
  transform: lazy(() => import('./widgets/matrix.js')),
  projection: lazy(() => import('./widgets/projection.js')),
  fourier: lazy(() => import('./widgets/fourier.js')),
  singular: lazy(() => import('./widgets/singular.js')),
  cosine: lazy(() => import('./widgets/cosine.js')),
  shift: lazy(() => import('./widgets/shift.js')),
  orbit: lazy(() => import('./widgets/orbit-figure.js')),
  network: lazy(() => import('./widgets/network.js')),
  rows: lazy(() => import('./widgets/rows-figure.js')),
  space: lazy(() => import('./widgets/space-figure.js')),
  colour: lazy(() => import('./widgets/colour-figure.js')),
  pose: lazy(() => import('./widgets/pose.js')),
  data: lazy(() => import('./widgets/data-figure.js')),
  rank: lazy(() => import('./widgets/rank.js')),
  steps: lazy(() => import('./widgets/steps.js')),
};

/** One widget, or a note when the registry refuses it. */
export function WidgetSlot({ raw, locale, preview = false }: { raw: unknown; locale: RenderLocale; preview?: boolean }) {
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
      <Component key={widgetKey(parsed.widget)} widget={parsed.widget} locale={locale} />
    </Suspense>
  );
}

/**
 * A lesson body: sanitised Markdown with KaTeX, and its widgets. The student app and the admin CMS preview both use it;
 * `preview` also lists why a widget was refused. `contents` draws the list of headings above the text, and gives the headings
 * their IDs: only for a page with one body.
 */
export function LessonBody({
  markdown,
  widgets = [],
  locale,
  preview = false,
  contents,
}: {
  markdown: string;
  widgets?: readonly unknown[];
  locale: RenderLocale;
  preview?: boolean;
  contents?: (headings: LessonHeading[]) => ReactNode;
}) {
  const withIds = contents !== undefined;
  const { parts, headings } = useMemo(() => {
    const { html, headings } = withIds ? renderLesson(markdown, locale) : { html: renderMarkdown(markdown, locale), headings: [] };
    // The React inside Next.js 15 writes the HTML again when this object is a new one, and the focused heading and an opened answer would be gone.
    return { headings, parts: splitBody(html, widgets.length).map((part) => ('html' in part ? { __html: part.html } : part)) };
  }, [markdown, widgets.length, withIds, locale]);
  return (
    <>
      {contents?.(headings)}
      <div className="qm-lesson-body">
        {parts.map((part, i) =>
          '__html' in part ? <div key={i} dangerouslySetInnerHTML={part} /> : <WidgetSlot key={i} raw={widgets[part.widget]} locale={locale} preview={preview} />,
        )}
      </div>
    </>
  );
}
