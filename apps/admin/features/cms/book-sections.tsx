'use client';

import { useRef, useState } from 'react';
import { StatusBadge } from '../../components/ui/ui';
import { searchBooks } from './actions';
import type { BookSection, FoundSection } from './books';
import type { CmsMessages } from './messages';

const MAX = 5;
const keyOf = (s: BookSection) => `${s.bookId}/${s.sectionId}`;

/** The sections of books that a topic points to. Like the rest of the form, nothing is saved before "Save topic". */
export function BookSections({ saved, m }: { saved: (BookSection & { place?: string; lang?: string; missing: boolean })[]; m: CmsMessages['books'] }) {
  const [chosen, setChosen] = useState(saved);
  const [found, setFound] = useState<FoundSection[] | 'searching' | 'failed'>();
  const input = useRef<HTMLInputElement>(null);
  const asked = useRef(0);
  const has = (s: BookSection) => chosen.some((c) => keyOf(c) === keyOf(s));

  async function search() {
    const query = input.current?.value.trim() ?? '';
    if (query === '') return;
    const n = ++asked.current;
    setFound('searching');
    const result = await searchBooks(query).catch(() => 'failed' as const);
    if (n === asked.current) setFound(result);
  }

  return (
    <fieldset className="qc-books" aria-describedby="book-sections-hint">
      <legend>{m.legend}</legend>
      <p id="book-sections-hint">{m.hint}</p>
      <input type="hidden" name="shownBookSections" value={saved.map(keyOf).join(' ')} />
      {chosen.length === 0 ? null : (
        <ul>
          {chosen.map((s) => (
            <li key={keyOf(s)}>
              <input type="hidden" name="bookSection" value={keyOf(s)} />
              <span>
                <strong lang={s.lang}>{s.title}</strong> <small lang={s.lang}>{s.place ?? s.bookId}</small>
                {s.missing ? (
                  <small>
                    <StatusBadge tone="warn">{m.gone}</StatusBadge> {m.missing}
                  </small>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() => {
                  setChosen((all) => all.filter((c) => c !== s));
                  // The pressed button goes away.
                  input.current?.focus();
                }}
              >
                {m.remove}
                <span className="qo-sr" lang={s.lang}>
                  : {s.title}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="qc-books-search" role="search">
        <label>
          {m.search}
          <input
            ref={input}
            type="search"
            maxLength={100}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              // Enter would save the topic.
              event.preventDefault();
              void search();
            }}
          />
        </label>
        <button type="button" onClick={() => void search()}>
          {m.searchButton}
        </button>
      </div>
      <p role="status">
        {found === undefined ? null : found === 'searching' ? m.searching : found === 'failed' ? m.searchFailed : found.length === 0 ? m.none : `${m.found} ${found.length}.`}{' '}
        {chosen.length >= MAX ? m.full : null}
      </p>
      {!Array.isArray(found) ? null : (
        <ul>
          {found.map((s) => (
            <li key={keyOf(s)}>
              <span lang={s.lang}>
                <strong>{s.title}</strong> <small>{[s.place, ...s.terms].join(' · ')}</small>
              </span>
              <button
                type="button"
                aria-disabled={has(s) || chosen.length >= MAX}
                onClick={() => {
                  if (!has(s) && chosen.length < MAX) setChosen((all) => [...all, { ...s, missing: false }]);
                }}
              >
                {has(s) ? m.added : m.add}
                <span className="qo-sr" lang={s.lang}>
                  : {s.title}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
