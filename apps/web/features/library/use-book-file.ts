'use client';

import { useEffect, useState } from 'react';
import { INDEX_PATH, bookPath, isBook, isIndex, loadBookFile, type Book, type Loaded } from './books';

/** `path` undefined waits, for a path that comes from another file. */
export function useBookFile<T>(path: string | undefined, guard: (v: unknown) => v is T): Loaded<T> {
  const [loaded, setLoaded] = useState<Loaded<T>>({ state: 'loading' });
  useEffect(() => {
    if (path === undefined) return;
    let live = true;
    setLoaded({ state: 'loading' });
    void loadBookFile(path, guard).then((result) => {
      if (live) setLoaded(result);
    });
    return () => {
      live = false;
    };
  }, [path, guard]);
  return loaded;
}

/** The address has no edition: the index names the one in use. */
export function useBook(bookId: string) {
  const index = useBookFile(INDEX_PATH, isIndex);
  const entry = index.state === 'ok' ? index.data.books.find((b) => b.id === bookId) : undefined;
  const file = useBookFile(entry && bookPath(entry), isBook);
  const book: Loaded<Book> = index.state === 'error' ? index : index.state === 'ok' && !entry ? { state: 'error', missing: true } : file;
  return { entry, book };
}
