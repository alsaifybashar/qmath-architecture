import { describe, expect, it } from 'vitest';
import { bookSections, findSection, searchSections } from './books';

const bookIds = new Set(bookSections.map((s) => s.bookId));
const ids = async (query: string) => (await searchSections(query)).map((s) => s.sectionId);

describe('search in the books', () => {
  it('finds a section by words of its title in any order and case, and by its number', async () => {
    expect((await searchSections('introduction 4.1 EIGEN'))[0]).toEqual({
      bookId: 'austin-linear-algebra', sectionId: 'sec-eigen-intro', title: '4.1 An introduction to eigenvalues and eigenvectors',
      place: 'Understanding Linear Algebra: 4 Eigenvalues and eigenvectors', lang: 'en', terms: [],
    });
    // Each book has its own 4.1.
    expect((await ids('4.1')).slice(0, bookIds.size)).toContain('sec-eigen-intro');
  });

  it('finds a section by a heading or an index term, says which, and puts titles first', async () => {
    const augmented = (await searchSections('augmented matri')).find((s) => s.sectionId === 'sec-finding-solutions');
    expect(augmented?.terms).toEqual(expect.arrayContaining(['augmented matrix', 'Augmented matrices']));
    const found = await searchSections('matrix');
    const firstTerm = found.findIndex((s) => s.terms.length > 0);
    expect(firstTerm).toBeGreaterThan(0);
    expect(found.slice(0, firstTerm).every((s) => /matrix/i.test(s.title))).toBe(true);
    expect(found.slice(firstTerm).every((s) => s.terms.length > 0 && s.terms.length <= 3)).toBe(true);
    expect(new Set(found.map((s) => s.sectionId)).size).toBe(found.length);
  });

  it('finds nothing for no words or unknown ones, and at most 20 sections', async () => {
    expect([await ids('  '), await ids('zebra')]).toEqual([[], []]);
    expect(await ids('e')).toHaveLength(20);
  });

  it('knows every section, and none that is not in its book', () => {
    expect(bookSections.length).toBeGreaterThan(30);
    expect(findSection('austin-linear-algebra', 'sec-span')?.title).toBe('2.3 The span of a set of vectors');
    // Six chapters have an "Introduction" without a number.
    expect(findSection('austin-linear-algebra', 'chap4-2')?.title).toBe('4 Eigenvalues and eigenvectors: Introduction');
    // Two books can have the same title, so the page shows the book too.
    expect(new Set(bookSections.map((s) => `${s.place} ${s.title}`)).size).toBe(bookSections.length);
    expect([findSection('austin-linear-algebra', 'sec-gone'), findSection('other', 'sec-span')]).toEqual([undefined, undefined]);
  });
});
