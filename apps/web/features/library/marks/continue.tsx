'use client';

import { useEffect, useState } from 'react';
import { bookPath, isBook, loadBookFile, type BookEntry, type SectionEntry } from '../books';
import { marksApi } from './api';

export type Reading = { book: BookEntry; section: SectionEntry };

/**
 * The section that the student read last, in each book that they have begun. Undefined until the answers are there.
 * shortcut: one request for each book of the library; ask for a list of positions when there are more than about ten.
 */
export function useReading(books: BookEntry[], owner: string | undefined): Reading[] | undefined {
  const [read, setRead] = useState<Reading[]>();
  useEffect(() => {
    if (owner === undefined || books.length === 0) return;
    let live = true;
    void Promise.all(
      books.map(async (book) => {
        const at = await marksApi.position(owner, book.id);
        if (!at.ok || at.body.sectionId === null) return [];
        const file = await loadBookFile(bookPath(book), isBook);
        const section = file.state === 'ok' ? file.data.chapters.flatMap((c) => c.sections).find((s) => s.id === at.body.sectionId) : undefined;
        return section ? [{ book, section }] : [];
      }),
    ).then((found) => live && setRead(found.flat()));
    return () => {
      live = false;
    };
  }, [books, owner]);
  return read;
}
