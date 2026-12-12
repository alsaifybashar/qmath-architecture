import { problems } from '@qmath/server';

/** One problem in an editor's input, reported as a VALIDATION_FAILED entry. */
interface Issue {
  path: string;
  message: string;
}

// Display math first, so `$$...$$` is not read as two empty inline spans.
const MATH = /\$\$[\s\S]*?\$\$|\$(?:\\.|[^$\\\n])+\$/g;
const HTML_TAG = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s[^<>]*)?\/?>|<!--|<!\[CDATA\[|<![A-Za-z]/;
const UNSAFE_URL = /(?:^|[\s("'<[=])(?:javascript|vbscript|data)\s*:/i;
const KATEX_LINK = /\\(?:href|url|includegraphics|htmlClass|htmlId|htmlStyle|htmlData)\b/;

function issuesIn(text: string, path: string): Issue[] {
  const issues: Issue[] = [];
  if (HTML_TAG.test(text.replace(MATH, ''))) issues.push({ path, message: 'Raw HTML is not allowed; use Markdown or a widget' });
  if (UNSAFE_URL.test(text)) issues.push({ path, message: 'javascript:, vbscript: and data: links are not allowed' });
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
