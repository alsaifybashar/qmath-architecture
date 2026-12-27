import { renderInline, renderMarkdown } from '@qmath/render';
import { memo } from 'react';

/**
 * A question stem or feedback text: Markdown with LaTeX through the shared, sanitising renderer. `inline` fits a label.
 * Memo: the React inside Next.js writes the HTML again at each render, which a screen reader can repeat and which scrolls a long line back.
 */
export const Markdown = memo(function Markdown({ text, inline = false }: { text: string; inline?: boolean }) {
  return inline ? <span dangerouslySetInnerHTML={{ __html: renderInline(text) }} /> : <div dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
});
