import type { Locale } from './catalog.js';

/**
 * What an exam template version still needs before its item may be published: a non-blank title in each locale, which
 * students see on the template list. A missing version lacks every required field. The names are api.md's
 * `extra.missing[]` entries. Too few published exam questions is not a gap: exams refuses the attempt start with 409.
 */
export function missingTemplateForPublish(t: { title: Record<Locale, string> } | undefined): string[] {
  if (t === undefined) return ['title.en', 'title.sv', 'durationSec', 'questionCount', 'passRatio'];
  return (['en', 'sv'] as const).filter((l) => !t.title[l]?.trim()).map((l) => `title.${l}`);
}
