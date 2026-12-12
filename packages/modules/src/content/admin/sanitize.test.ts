import { describe, expect, it } from 'vitest';
import { ProblemError } from '@qmath/server';
import { assertSafeContent } from './sanitize.js';

function issues(fields: Record<string, unknown>): string[] {
  try {
    assertSafeContent(fields);
    return [];
  } catch (error) {
    if (!(error instanceof ProblemError)) throw error;
    return ((error.extra?.['errors'] ?? []) as { path: string }[]).map((e) => e.path);
  }
}

describe('assertSafeContent', () => {
  it('accepts Markdown with inequalities and angle brackets inside math', () => {
    expect(issues({ body: 'Om $a<b$ och $$\\langle x, y \\rangle < 1$$ gäller [länk](https://qmath.se) och $x<y>z$.' })).toEqual([]);
    expect(issues({ body: 'Plain text: 3 < 5 and 7 > 2, a -> b' })).toEqual([]);
  });

  it('refuses raw HTML outside math', () => {
    for (const body of ['<script>alert(1)</script>', 'x <img src=x onerror=alert(1)> y', '<!-- hidden -->', '<a href="https://x">x</a>', '</div>']) {
      expect(issues({ body })).toEqual(['body']);
    }
  });

  it('refuses script and data links in any casing', () => {
    expect(issues({ body: '[click](JavaScript:alert(1))' })).toEqual(['body']);
    expect(issues({ body: '![x](data:image/svg+xml;base64,AAA)' })).toEqual(['body']);
  });

  it('refuses the known bypasses: < inside an attribute, escaped dollar, encoded colon, reference definitions', () => {
    for (const body of [
      '<img src="<" onerror=alert(1)>',
      '\\$<img src=x onerror=alert(1)>$',
      '[a](javascript&colon;alert(1))',
      '[a](java&#115;cript:alert(1))',
      '[a](<JAVA\tSCRIPT:alert(1)>)',
      '[a](vbscript:x)',
      '[a]\n\n[a]:javascript:alert(1)',
      '<?php ?>',
    ]) {
      expect(issues({ body })).toContain('body');
    }
    expect(issues({ widgets: [{ href: ' javascript:alert(1)' }] })).toEqual(['widgets[0].href']);
  });

  it('does not flag prose that merely mentions data or ends a sentence with a colon', () => {
    expect(issues({ body: 'Data: five points. See [docs](https://qmath.se/data:x) and pay \\$5.' })).toEqual([]);
  });

  it('refuses KaTeX commands that link or inject HTML', () => {
    expect(issues({ body: '$\\href{https://evil}{x}$' })).toEqual(['body']);
    expect(issues({ body: '$\\htmlClass{x}{y}$' })).toEqual(['body']);
  });

  it('walks nested widget parameters and names the path', () => {
    expect(issues({ widgets: [{ type: 'graph', params: { label: 'ok', caption: '<b>bold</b>' } }] })).toEqual(['widgets[0].params.caption']);
  });

  it('reports a 400 VALIDATION_FAILED', () => {
    expect(() => assertSafeContent({ body: '<script>' })).toThrow(expect.objectContaining({ code: 'VALIDATION_FAILED' }));
  });
});
