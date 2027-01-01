'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { PageTop } from '../../components/shell/page-top';
import type { Locale } from '../../i18n/config';
import { bookHref, isId, isSection, libraryHref, numbered, sectionHref, sectionPath, type Book, type Section, type SectionEntry } from './books';
import { SectionFigures, SectionMarks } from './extras';
import { loadFontsLater } from './formula-fonts';
import { PANEL_ID, TOOLS_ID } from './marks/marks';
import { markMessages } from './marks/messages';
import { libraryMessages } from './messages';
import { AboutBook, Pending, Sections, useTitle } from './parts';
import { findPlace, followPlace, holdPlace } from './place';
import { buildSection } from './section-html';
import { changeSize, loadSize, saveSize } from './text-size';
import { useBook, useBookFile } from './use-book-file';

const loadKatex = () => import('katex').then((m) => m.default);

/** Goes to the part that the address names. The text comes long after the browser looked for it. */
function showPart() {
  const target = document.getElementById(window.location.hash.slice(1));
  if (!target?.closest('#qm-book-article')) return;
  target.tabIndex = -1;
  holdPlace({ id: target.id, offset: 16, height: 0 });
  target.focus({ preventScroll: true });
}

/**
 * What is wider than its box scrolls inside it, so the keyboard has to reach it. Nothing else is a stop on the way. Only what the browser has laid
 * out is measured (library.css): asking for the size of the rest would lay out the whole section at once.
 */
export function markScrollable(text: HTMLElement) {
  const inline = '.bk-fx:not(.bk-display) > .katex';
  const isWide = (box: HTMLElement) => box.scrollWidth > box.clientWidth;
  const boxes = [...text.querySelectorAll<HTMLElement>(`.katex-display, .bk-scroll, .bk-code, .bk-row, ${inline}`)]
    .filter((box) => box.checkVisibility?.({ contentVisibilityAuto: true }) ?? true)
    .map((box) => {
      // A formula in a line becomes a box only as a stop (library.css). Until then it is a part of it that is too wide for the line.
      if (box.matches(inline)) return { box, wide: isWide(box) || [...box.querySelectorAll<HTMLElement>('.katex-base')].some(isWide) };
      // A row that puts its panels below each other does not scroll.
      return { box, wide: isWide(box) && getComputedStyle(box).flexWrap !== 'wrap' };
    });
  for (const { box, wide } of boxes) {
    if (wide) box.tabIndex = 0;
    else if (box.getAttribute('tabindex') === '0') box.removeAttribute('tabindex');
  }
}

/** One element that React leaves alone once it is filled: marks are ranges over its text nodes (LIB-05). */
function SectionText({ locale, book, section, owner }: { locale: Locale; book: Book; section: Section; owner: string | undefined }) {
  const holder = useRef<HTMLDivElement>(null);
  const [text, setText] = useState<HTMLElement>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    loadKatex()
      .then((katex) => buildSection(section.html, book, locale, katex))
      .then(
        (content) => {
          if (!live || !holder.current) return;
          holder.current.replaceChildren(content);
          setText(holder.current);
        },
        () => live && setFailed(true),
      );
    return () => {
      live = false;
    };
  }, [book, section, locale]);
  useEffect(() => {
    if (!text) return;
    const unfollow = followPlace(text, showPart);
    const forget = loadFontsLater(text);
    const mark = () => markScrollable(text);
    // Runs once at the start too. The fonts of the formulas and the parts far below come later, each with an event of its own.
    const observer = new ResizeObserver(mark);
    observer.observe(text);
    document.fonts?.addEventListener('loadingdone', mark);
    text.addEventListener('contentvisibilityautostatechange', mark);
    return () => {
      unfollow();
      forget();
      observer.disconnect();
      document.fonts?.removeEventListener('loadingdone', mark);
      text.removeEventListener('contentvisibilityautostatechange', mark);
    };
  }, [text]);
  return (
    <>
      {text ? null : <Pending loaded={{ state: failed ? 'error' : 'loading' }} missing="" locale={locale} />}
      <div ref={holder} className="qm-book-text" lang={book.lang} />
      {text ? (
        <>
          <SectionFigures locale={locale} book={book} section={section} text={text} />
          <SectionMarks locale={locale} book={book} section={section} text={text} owner={owner} />
        </>
      ) : null}
    </>
  );
}

/** Beside the text on a wide screen, behind the button "Contents" on a narrow one (library.css). */
function Contents({ locale, book, current }: { locale: Locale; book: Book; current: string }) {
  const m = libraryMessages(locale);
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = panel.current;
    if (!nav) return;
    const showCurrent = () => {
      const link = nav.querySelector<HTMLElement>('[aria-current]');
      if (link) nav.scrollTop += link.getBoundingClientRect().top - nav.getBoundingClientRect().top - nav.clientHeight / 3;
    };
    showCurrent();
    nav.addEventListener('toggle', showCurrent);
    // An open panel would lie over the text once the window is wide.
    const wide = window.matchMedia('(min-width: 62rem)');
    const close = () => nav.hidePopover?.();
    wide.addEventListener('change', close);
    return () => {
      nav.removeEventListener('toggle', showCurrent);
      wide.removeEventListener('change', close);
    };
  }, []);
  return (
    <nav ref={panel} id="qm-book-contents" popover="auto" className="qm-book-contents" aria-label={m.contents}>
      <header>
        <h2>{m.contents}</h2>
        <a className="qm-book-find" href={libraryHref(locale)}>
          {m.search}
        </a>
        <button type="button" className="qm-button-quiet" popoverTarget="qm-book-contents" popoverTargetAction="hide">
          {m.close}
        </button>
      </header>
      <div lang={book.lang}>
        {book.chapters.map((c) => (
          <details key={c.id} open={c.sections.some((s) => s.id === current)}>
            <summary>{c.number ? `${c.number}. ${c.title}` : c.title}</summary>
            <Sections book={book} chapter={c} locale={locale} current={current} />
          </details>
        ))}
      </div>
    </nav>
  );
}

function Pager({ locale, book, current }: { locale: Locale; book: Book; current: string }) {
  const m = libraryMessages(locale);
  const all = book.chapters.flatMap((c) => c.sections);
  const at = all.findIndex((s) => s.id === current);
  const link = (label: string, rel: string, s: SectionEntry | undefined) =>
    s ? (
      <a href={sectionHref(locale, book.id, s.id)} rel={rel}>
        <small>{label}</small>
        <span lang={book.lang}>{numbered(s)}</span>
      </a>
    ) : null;
  return (
    <nav className="qm-book-pager" aria-label={m.pager}>
      {link(m.previous, 'prev', all[at - 1])}
      {link(m.next, 'next', all[at + 1])}
    </nav>
  );
}

/** Mounted only in the browser, after the files have come, so it can read the text size at once. */
function Reader({ locale, book, entry, owner, children }: { locale: Locale; book: Book; entry: SectionEntry; owner: string | undefined; children: ReactNode }) {
  const m = libraryMessages(locale);
  const marks = markMessages(locale);
  const [size, setSize] = useState(loadSize);
  const article = useRef<HTMLElement>(null);
  const [changed, setChanged] = useState(false);
  const step = (by: 1 | -1) => {
    const next = changeSize(size, by);
    const text = article.current?.querySelector<HTMLElement>('.qm-book-text');
    const place = text ? findPlace(text) : undefined;
    flushSync(() => {
      setSize(next);
      setChanged(true);
    });
    if (place) holdPlace(place);
    saveSize(next);
  };
  const sizeButton = (by: 1 | -1, label: string, sign: string) => (
    <button type="button" aria-label={label} aria-disabled={changeSize(size, by) === size} onClick={() => step(by)}>
      {sign}
    </button>
  );
  return (
    <div className="qm-reader" data-marks={owner === undefined ? undefined : ''}>
      <a href="#qm-book-article" className="qm-skip-link">
        {m.skip}
      </a>
      <div className="qm-reader-bar">
        <button type="button" className="qm-reader-contents" popoverTarget="qm-book-contents">
          {m.contents}
        </button>
        <span className="qm-reader-title" lang={book.lang}>
          {numbered(entry)}
        </span>
        {sizeButton(-1, m.smaller, 'A−')}
        {sizeButton(1, m.larger, 'A+')}
        {owner === undefined ? null : <span id={TOOLS_ID} className="qm-marks-ui" />}
        <span role="status" className="qm-reader-size">
          {changed ? m.textSize(size) : null}
        </span>
      </div>
      <Contents locale={locale} book={book} current={entry.id} />
      <article ref={article} id="qm-book-article" tabIndex={-1} style={{ '--qm-book-size': size / 100 } as CSSProperties}>
        <p className="qm-back qm-page-back">
          <a href={bookHref(locale, book.id)} lang={book.lang}>
            {book.title}
          </a>
        </p>
        <p className="qm-reader-language">
          {book.lang === locale ? null : `${m.bookIn(book.lang)} `}
          {owner === undefined ? (
            <>
              {marks.visitor} <a href={`/${locale}/sign-in?next=${encodeURIComponent(sectionHref(locale, book.id, entry.id))}`}>{marks.signIn}</a>
            </>
          ) : (
            <>
              {marks.hint} <span className="qm-mark-tap-hint">{marks.tapHint}</span>
            </>
          )}
        </p>
        <h1 lang={book.lang}>
          {entry.number ? <span>{entry.number} </span> : null}
          {entry.title}
        </h1>
        {children}
        <Pager locale={locale} book={book} current={entry.id} />
        <AboutBook book={book} section={entry} locale={locale} />
      </article>
      {owner === undefined ? null : <aside id={PANEL_ID} popover="auto" className="qm-marks-ui qm-book-marks" aria-label={marks.yourMarks} />}
    </div>
  );
}

/** `owner` is the signed-in student, from the session on the server. */
export function SectionView({ locale, bookId, sectionId, owner }: { locale: Locale; bookId: string; sectionId: string; owner?: string | undefined }) {
  const m = libraryMessages(locale);
  const { entry: known, book } = useBook(bookId);
  const section = useBookFile(known && isId(sectionId) ? sectionPath(known, sectionId) : undefined, isSection);
  const entry = book.state === 'ok' ? book.data.chapters.flatMap((c) => c.sections).find((s) => s.id === sectionId) : undefined;
  useTitle(entry && numbered(entry));
  useEffect(() => void loadKatex().catch(() => undefined), []);
  if (book.state !== 'ok') {
    return (
      <>
        <PageTop heading={m.heading} back={{ href: libraryHref(locale), label: m.allBooks }} />
        <Pending loaded={book} missing={m.bookNotFound} locale={locale} />
      </>
    );
  }
  if (!entry) {
    return (
      <>
        <PageTop heading={m.contents} back={{ href: bookHref(locale, bookId), label: book.data.title }} />
        <Pending loaded={{ state: 'error', missing: true }} missing={m.sectionNotFound} locale={locale} />
      </>
    );
  }
  return (
    <Reader locale={locale} book={book.data} entry={entry} owner={owner}>
      {section.state === 'ok' ? <SectionText locale={locale} book={book.data} section={section.data} owner={owner} /> : <Pending loaded={section} missing={m.sectionNotFound} locale={locale} />}
    </Reader>
  );
}
