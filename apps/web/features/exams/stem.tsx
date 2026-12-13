import { renderMarkdown } from '@qmath/render';

/** A question stem or feedback text: Markdown with LaTeX through the shared, sanitising renderer. */
export function Markdown({ text }: { text: string }) {
  return <div dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}
