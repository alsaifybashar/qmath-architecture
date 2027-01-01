/** Differences between the author's source and our files that are right as they are. `verify` fails when one is not needed any more. */
export const REASONS: Record<string, { section: string; expected: string; found: string; reason: string }[]> = {
  'austin-linear-algebra': [
    {
      section: 'frontmatter-4',
      expected: '',
      found:
        '*Edition* 2026 Update *Website* →https://understandinglinearalgebra.org|`understandinglinearalgebra.org` ©2026 David Austin This work is licensed under a →https://creativecommons.org/licenses/by/4.0/|Creative Commons Attribution 4.0 International License. IMAGE:license ALT: Creative Commons logo',
      reason: 'PreTeXt writes the colophon from the data about the book, which the source keeps in another place. Compared by hand.',
    },
    { section: 'sec-least-squares', expected: 'LIST:default', found: 'LIST:a', reason: 'The source leaves the marks of this list to PreTeXt; the page shows (a), (b).' },
    { section: 'sec-pivots', expected: 'LIST:default', found: 'LIST:1', reason: 'The source leaves the marks of this list to PreTeXt; the page shows 1, 2.' },
    { section: 'sec-sage-introduction', expected: 'LIST:default', found: 'LIST:a', reason: 'The source leaves the marks of these two lists to PreTeXt; the page shows (a), (b).' },
  ],
  'lebl-diffyqs': [
    { section: 'classification_section', expected: 'N:0.3.1', found: '', reason: 'The page of the author gives the part with the exercises of this section no number.' },
    { section: 'notes_section', expected: 'LIST:default', found: 'LIST:1', reason: 'The source leaves the marks of this list to PreTeXt; the page shows 1, 2.' },
  ],
};
