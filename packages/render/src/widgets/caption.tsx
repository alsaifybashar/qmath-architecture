import { renderInline } from '../markdown.js';

export function Caption({ text }: { text: string | undefined }) {
  return text === undefined ? null : <figcaption dangerouslySetInnerHTML={{ __html: renderInline(text) }} />;
}
