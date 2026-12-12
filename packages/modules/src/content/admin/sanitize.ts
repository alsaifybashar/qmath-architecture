import { problems } from '@qmath/server';

/** One problem in an editor's input, reported as a VALIDATION_FAILED entry. */
interface Issue {
  path: string;
  message: string;
}

// Display math first, so `$$...$$` is not read as two empty inline spans. An escaped `\$` is a literal dollar sign.
const MATH = /(?<!\\)\$\$[\s\S]*?\$\$|(?<!\\)\$(?:\\.|[^$\\\n])+\$/g;
// Any tag-like `<` outside math: a full-tag pattern can be fooled by `<` inside a quoted attribute value.
const HTML_START = /<[A-Za-z/!?]/;
const KATEX_LINK = /\\(?:href|url|includegraphics|htmlClass|htmlId|htmlStyle|htmlData)\b/;
// Inline link and image destinations, and reference definitions (`[a]: dest`).
const LINK_DEST = /\]\(\s*(?:<([^>\n]*)>|([^)\s]*))|^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*(?:<([^>\n]*)>|(\S+))/gm;
// A data: URL always has a type or comma right after the colon, so prose such as "Data: five points" passes.
const UNSAFE_SCHEME = /^(?:javascript:|vbscript:|data:\S)/i;

/** What a browser would see as the URL: entities decoded (CommonMark does), tabs, newlines and controls removed. */
function normaliseUrl(url: string): string {
  return url
    .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16) % 0x110000))
    .replace(/&#(\d+);?/g, (_, dec: string) => String.fromCodePoint(Number(dec) % 0x110000))
    .replace(/&colon;/gi, ':')
    .replace(/&(?:tab|newline);/gi, '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trimStart();
}

function issuesIn(text: string, path: string): Issue[] {
  const issues: Issue[] = [];
  if (HTML_START.test(text.replace(MATH, ''))) issues.push({ path, message: 'Raw HTML is not allowed; use Markdown or a widget' });
  const urls = [text, ...[...text.matchAll(LINK_DEST)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? '')];
  if (urls.some((url) => UNSAFE_SCHEME.test(normaliseUrl(url)))) {
    issues.push({ path, message: 'javascript:, vbscript: and data: links are not allowed' });
  }
  if (KATEX_LINK.test(text)) issues.push({ path, message: 'KaTeX \\href, \\url, \\includegraphics and \\html* are not allowed' });
  return issues;
}

function walk(value: unknown, path: string, out: Issue[]): void {
  if (typeof value === 'string') out.push(...issuesIn(value, path));
  else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${path}[${i}]`, out));
  else if (typeof value === 'object' && value !== null) for (const [k, v] of Object.entries(value)) walk(v, `${path}.${k}`, out);
}

/**
 * Sanitise on write (api.md §4.11): CMS text is Markdown with LaTeX, so anything that would become script or markup is
 * refused with 400 rather than silently stripped, and the editor sees why. The render step applies the same rules again
 * at publish time (README §5.2).
 */
export function assertSafeContent(fields: Record<string, unknown>): void {
  const issues: Issue[] = [];
  for (const [path, value] of Object.entries(fields)) walk(value, path, issues);
  if (issues.length > 0) throw problems.validationFailed(issues);
}
