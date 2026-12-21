import { renderInline, renderMarkdown } from '@qmath/render';

/** A question stem or feedback text: Markdown with LaTeX through the shared, sanitising renderer. `inline` fits a label. */
export function Markdown({ text, inline = false }: { text: string; inline?: boolean }) {
  return inline ? <span dangerouslySetInnerHTML={{ __html: renderInline(text) }} /> : <div dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}
