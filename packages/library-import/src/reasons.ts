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
  'active-calculus': [
    {
      section: 'frontmatter-3',
      expected: '',
      found:
        '*Edition* Second *Website* →https://activecalculus.org|`https://activecalculus.org` ©2012–2025 Matthew Boelkins Permission is granted to copy and (re)distribute this material in any format and/or adapt it (even commercially) under the terms of the Creative Commons Attribution-ShareAlike 4.0 International License. The work may be used for free in any way by any party so long as attribution is given to the author(s) and if the material is modified, the resulting contributions are distributed under the same license as this original. All trademarks™ are the registered® marks of their respective owners. The graphic IMAGE:CC-BY-SA-license ALT: described in detail following the image ADD ALT TEXT TO THIS IMAGE that may appear in other locations in the text shows that the work is licensed with the Creative Commons and that the work may be used for free by any party so long as attribution is given to the author(s) and if the material is modified, the resulting contributions are distributed under the same license as this original. Learn more at →https://creativecommons.org/licenses/by-sa/4.0/|https://creativecommons.org/licenses/by-sa/4.0/.',
      reason: 'PreTeXt writes the colophon from the data about the book, which the source keeps in another place. Compared by hand.',
    },
    { section: 'exercises-answers', expected: 'LIST:default', found: 'LIST:1', reason: 'The source leaves the marks of these lists to PreTeXt; the page shows 1, 2.' },
    { section: 'sec-8-1-linear-poly', expected: 'LIST:default', found: 'LIST:a', reason: 'The source leaves the marks of this list to PreTeXt; the page shows (a), (b).' },
    {
      section: 'sec-5-6-num-int',
      expected: '→REF:sec-5-6-num-int#T-5-6-Ex2',
      found: 'Table 5.6.5',
      reason: 'In the title of a table the author’s page writes the reference as text, not as a link.',
    },
  ],
  'lebl-diffyqs': [
    { section: 'classification_section', expected: 'N:0.3.1', found: '', reason: 'The page of the author gives the part with the exercises of this section no number.' },
    { section: 'notes_section', expected: 'LIST:default', found: 'LIST:1', reason: 'The source leaves the marks of this list to PreTeXt; the page shows 1, 2.' },
  ],
};
