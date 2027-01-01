'use client';

import 'katex/dist/katex.min.css';
import { useEffect, useState } from 'react';
import { SignInPrompt } from '../../../components/shell/sign-in-prompt';
import type { Locale } from '../../../i18n/config';
import type { Problem } from '../../exams/api';
import { problemText } from '../../notes/editor';
import { INDEX_PATH, bookPath, isBook, isIndex, isSection, libraryHref, loadBookFile, numbered, sectionHref, sectionPath, type BookEntry, type Loaded, type SectionEntry } from '../books';
import { buildSection } from '../section-html';
import { useBookFile } from '../use-book-file';
import { marksApi, type Mark } from './api';
import { MarkText } from './card';
import './marks.css';
import { markMessages } from './messages';
import { locate, quoteNodes } from './passage';
import { isWaiting, stillWaiting, waitingMarks, type MyMark } from './use-marks';

/** What the files of the book say about a mark. Until they are here, and when they do not come, its quote has to do. */
interface Found {
  section?: SectionEntry | undefined;
  nodes?: (string | Element)[] | undefined;
  /** The block where the mark begins in the edition of today. */
  anchor?: string | undefined;
  changed: boolean;
}

const files = new Map<string, Promise<Loaded<unknown>>>();
/** Many marks stand in the same few files. */
function readOnce<T>(path: string, guard: (v: unknown) => v is T): Promise<Loaded<T>> {
  const file = files.get(path) ?? loadBookFile(path, guard);
  files.set(path, file);
  void file.then((f) => void (f.state === 'error' && files.delete(path)));
  return file as Promise<Loaded<T>>;
}
const contents = new WeakMap<object, DocumentFragment>();

async function find(mark: Mark, entry: BookEntry, locale: Locale): Promise<Found> {
  const [book, section] = await Promise.all([readOnce(bookPath(entry), isBook), readOnce(sectionPath(entry, mark.sectionId), isSection)]);
  const title = section.state === 'ok' ? section.data : undefined;
  if (mark.kind === 'bookmark' || book.state !== 'ok' || section.state !== 'ok') return { section: title, changed: section.state === 'error' && section.missing === true };
  const text = contents.get(section.data) ?? Object.assign(document.createElement('template'), { innerHTML: section.data.html }).content;
  contents.set(section.data, text);
  const passage = locate(text, mark, entry.edition);
  if (!passage) return { section: title, changed: true };
  const quote = document.createElement('div');
  quote.append(...quoteNodes(text, passage).map((n) => (typeof n === 'string' ? n : n.cloneNode(true))));
  const drawn = await buildSection(quote.innerHTML, book.data, locale, (await import('katex')).default);
  return { section: title, nodes: [...drawn.childNodes].map((n) => (n.nodeType === 1 ? (n as Element) : (n.textContent ?? ''))), anchor: passage.startBlock, changed: false };
}

function Item({ mark, entry, gone, locale }: { mark: MyMark; entry: BookEntry | undefined; gone: boolean; locale: Locale }) {
  const m = markMessages(locale);
  const [found, setFound] = useState<Found>();
  useEffect(() => {
    if (!entry) return;
    let live = true;
    find(mark, entry, locale).then(
      (f) => live && setFound(f),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [mark, entry, locale]);
  const content = (
    <>
      <span className="qm-mark-section" lang={entry?.lang}>
        {found?.section ? numbered(found.section) : mark.sectionId}
      </span>
      {mark.kind === 'bookmark' ? (
        <span className="qm-mark-kind">
          <svg aria-hidden="true" viewBox="0 0 16 20">
            <path d="M2 2h12v16l-6-5-6 5z" />
          </svg>
          {m.bookmark}
        </span>
      ) : (
        <MarkText mark={mark} text={mark.draft?.text ?? mark.comment} nodes={found?.nodes} changed={found?.changed === true} state={isWaiting(mark) && m.notSaved} lang={entry?.lang} locale={locale} />
      )}
    </>
  );
  // A book that is gone has no page to go to, but its marks are the student's still.
  return (
    <li id={`qm-mark-${mark.annotationId}`} tabIndex={-1}>
      {gone ? (
        <div className="qm-mark-card">{content}</div>
      ) : (
        <a className="qm-mark-card" href={sectionHref(locale, mark.bookId, mark.sectionId, found?.anchor ?? (!entry || mark.edition === entry.edition ? (mark.startBlock ?? undefined) : undefined))}>
          {content}
        </a>
      )}
    </li>
  );
}

/** All marks and bookmarks of the student, by book, each with the way to its place. What is not saved yet comes first. */
export function BookMarks({ locale, owner }: { locale: Locale; owner: string }) {
  const m = markMessages(locale);
  const index = useBookFile(INDEX_PATH, isIndex);
  const [marks, setMarks] = useState<MyMark[]>([]);
  // The cursor of the next page: undefined before the first one, null after the last.
  const [cursor, setCursor] = useState<string | null>();
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState<Problem>();
  const [focus, setFocus] = useState<string>();

  const load = async (shown: MyMark[], from: string | undefined, live: () => boolean = () => true) => {
    setLoading(true);
    const got = await marksApi.all(owner, from);
    if (!live()) return;
    setLoading(false);
    setFailed(got.ok ? undefined : got.problem);
    if (!got.ok) return;
    // A mark that changed meanwhile has moved to the front, so a later page can hold one that is shown already.
    const waiting = stillWaiting(owner, shown.filter(isWaiting), got.body.items);
    const left = shown.filter((mark) => !isWaiting(mark) || waiting.includes(mark));
    const known = new Set(left.map((mark) => mark.annotationId));
    const fresh = got.body.items.filter((mark) => !known.has(mark.annotationId)).map((mark) => ({ ...mark, key: mark.annotationId }));
    setMarks([...left, ...fresh]);
    setCursor(got.body.nextCursor);
    if (from !== undefined) setFocus(fresh[0]?.annotationId);
  };
  useEffect(() => {
    let live = true;
    const waiting = waitingMarks(owner);
    setMarks(waiting);
    void load(waiting, undefined, () => live);
    return () => {
      live = false;
    };
  }, [owner]);
  // The button can be gone after the last page, so the focus goes to the first new mark.
  useEffect(() => {
    if (focus !== undefined) document.getElementById(`qm-mark-${focus}`)?.focus();
  }, [focus]);

  const books = [...new Set(marks.map((mark) => mark.bookId))];
  return (
    <section className="qm-all-marks" aria-labelledby="qm-all-marks">
      <h2 id="qm-all-marks">{m.books}</h2>
      {index.state === 'loading'
        ? null
        : books.map((bookId) => {
            const entry = index.state === 'ok' ? index.data.books.find((b) => b.id === bookId) : undefined;
            return (
              <section key={bookId} aria-labelledby={`qm-marks-${bookId}`}>
                <h3 id={`qm-marks-${bookId}`} lang={entry?.lang}>
                  {entry?.title ?? bookId}
                </h3>
                {index.state === 'ok' && !entry ? <p>{m.bookGone}</p> : null}
                <ul>
                  {marks
                    .filter((mark) => mark.bookId === bookId)
                    .map((mark) => (
                      <Item key={mark.key} mark={mark} entry={entry} gone={index.state === 'ok' && !entry} locale={locale} />
                    ))}
                </ul>
              </section>
            );
          })}
      {!loading && !failed && marks.length === 0 && cursor === null ? (
        <>
          <p>{m.noneInBooks}</p>
          <p>
            <a href={libraryHref(locale)}>{m.toLibrary}</a>
          </p>
        </>
      ) : null}
      {failed?.status === 401 ? (
        <SignInPrompt locale={locale} />
      ) : failed ? (
        <div role="alert" className="qm-notice">
          <p>{problemText(failed, locale, m.listFailed)}</p>
        </div>
      ) : null}
      <p role="status">{loading ? m.loading : null}</p>
      {failed?.status !== 401 && (failed || typeof cursor === 'string') ? (
        <button type="button" aria-disabled={loading} onClick={() => void (loading || load(marks, cursor ?? undefined))}>
          {failed ? m.retry : m.more}
        </button>
      ) : null}
    </section>
  );
}
