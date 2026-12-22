// Not in lesson-body.tsx: the CMS preview calls this on the server, which cannot call a function of a client module.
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
