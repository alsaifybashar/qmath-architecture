import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Resolves a task input reference like `docs/architecture/README.md#5.3` to text.
 * `#<n.m>` selects the markdown section whose heading starts with that number (e.g. "### 5.3 Exams")
 * up to the next heading of the same or higher level. `#<n>` selects "## n." style headings.
 * Without a fragment, the whole file is returned (truncated to maxChars).
 */
export function readDocRef(repoRoot: string, ref: string, maxChars = 40_000): string {
  const [file, frag] = ref.split("#") as [string, string | undefined];
  const text = readFileSync(join(repoRoot, file), "utf8");
  const body = frag ? extractSection(text, frag) ?? text : text;
  return body.length > maxChars ? body.slice(0, maxChars) + `\n\n[... truncated; read ${file} for the rest]` : body;
}

export function extractSection(markdown: string, number: string): string | undefined {
  const lines = markdown.split("\n");
  const esc = number.replace(/\./g, "\\.");
  const head = new RegExp(`^(#{1,6})\\s+${esc}(?:\\.|\\s)`);
  const start = lines.findIndex((l) => head.test(l));
  if (start === -1) return undefined;
  const level = head.exec(lines[start]!)![1]!.length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#{1,6})\s/.exec(lines[i]!);
    if (m && m[1]!.length <= level) { end = i; break; }
  }
  return lines.slice(start, end).join("\n").trim();
}
