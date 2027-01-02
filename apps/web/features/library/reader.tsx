'use client';

import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type ToggleEvent } from 'react';
import { createPortal, flushSync } from 'react-dom';
import { shellMessages } from '../../components/shell/messages';
import { PageTop } from '../../components/shell/page-top';
import type { Locale } from '../../i18n/config';
import { BookSearch } from './book-search';
import { bookHref, isId, isSection, libraryHref, numbered, sectionHref, sectionPath, type Book, type Section, type SectionEntry } from './books';
import { SectionFigures, SectionMarks } from './extras';
import { loadFontsLater } from './formula-fonts';
import { CONTENTS_ID, PANEL_ID, TOOLS_ID } from './marks/marks';
import { markMessages } from './marks/messages';
import { libraryMessages } from './messages';
import { AboutBook, Pending, Sections, useTitle } from './parts';
import { findPlace, followPlace, holdPlace, isHolding } from './place';
import { buildSection } from './section-html';
import { changeSize, loadSize, saveSize } from './text-size';
import { useBook, useBookFile } from './use-book-file';

/** Where the headings of the section go, once its text is there. */
const HEADINGS_ID = 'qm-book-headings';
/** Clear of the icons. */
const TOP_PX = 72;

const loadKatex = () => import('katex').then((m) => m.default);

/** Goes to the part that the address names. The text comes long after the browser looked for it. */
function showPart() {
  const target = document.getElementById(window.location.hash.slice(1));
  if (!target?.closest('#qm-book-article')) return;
  target.tabIndex = -1;
  holdPlace({ id: target.id, offset: TOP_PX, height: 0 });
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

/** A link to a part of this section opens no page, so the panel has to go by itself. */
function follow(event: MouseEvent) {
  const link = (event.target as Element).closest('a');
  if (!link?.hash || link.pathname !== window.location.pathname) return;
  document.getElementById(CONTENTS_ID)?.hidePopover?.();
  // The address stays as it is, so nothing else says that the student wants to go there again.
  if (link.hash === window.location.hash) showPart();
}

/**
 * While the panel is open, neither the keyboard nor a press reaches what lies behind it. Before it closes, because the browser then gives the focus
 * back to the icon.
 */
function shutRest({ currentTarget: panel, newState }: ToggleEvent<HTMLElement>) {
  for (const el of panel.parentElement?.children ?? []) if (el !== panel) el.toggleAttribute('inert', newState === 'open');
}

/** In the panel, but a child of the text for React: its clicks do not come by the panel. */
function Headings({ book, text, locale }: { book: Book; text: HTMLElement; locale: Locale }) {
  const place = document.getElementById(HEADINGS_ID);
  const headings = [...text.querySelectorAll<HTMLElement>('.bk-section[id] > h2')];
  if (!place || headings.length === 0) return null;
  return createPortal(
    <>
      <h2>{libraryMessages(locale).onThisPage}</h2>
      <ul lang={book.lang} onClick={follow}>
        {headings.map((h) => (
          <li key={h.parentElement?.id}>
            {/* A copy, so that its formulas look the same here. */}
            <a href={`#${h.parentElement?.id}`} ref={(a) => a?.replaceChildren(...h.cloneNode(true).childNodes)} />
          </li>
        ))}
      </ul>
    </>,
    place,
  );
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
          <Headings book={book} text={text} locale={locale} />
          <SectionFigures locale={locale} book={book} section={section} text={text} />
          <SectionMarks locale={locale} book={book} section={section} text={text} owner={owner} />
        </>
      ) : null}
    </>
  );
}

/** All that is not the text, in one panel: the ways on, the student's marks and the size of the text. */
function Contents({ locale, book, current, owner, children }: { locale: Locale; book: Book; current: string; owner: string | undefined; children: ReactNode }) {
  const m = libraryMessages(locale);
  const marks = markMessages(locale);
  const { sections, account } = shellMessages(locale);
  const books = useMemo(() => [book], [book]);
  return (
    <nav id={CONTENTS_ID} popover="auto" className="qm-book-contents" aria-label={m.contents} onClick={follow} onBeforeToggle={shutRest}>
      <header>
        <BookSearch books={books} locale={locale} isInReader />
        <button type="button" className="qm-reader-icon" popoverTarget={CONTENTS_ID} popoverTargetAction="hide">
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
          <span>{m.close}</span>
        </button>
      </header>
      <div className="qm-contents-rest">
        <div id={HEADINGS_ID} />
        <h2>{m.chapters}</h2>
        <div lang={book.lang}>
          {book.chapters.map((c) => (
            <details key={c.id} open={c.sections.some((s) => s.id === current)}>
              <summary>{c.number ? `${c.number}. ${c.title}` : c.title}</summary>
              <Sections book={book} chapter={c} locale={locale} current={current} />
            </details>
          ))}
        </div>
        {owner === undefined ? (
          <>
            <h2>{marks.yourMarks}</h2>
            <p>{marks.visitor}</p>
            <a className="qm-book-find" href={`/${locale}/sign-in?next=${encodeURIComponent(sectionHref(locale, book.id, current))}`}>
              {marks.signIn}
            </a>
          </>
        ) : (
          <section id={PANEL_ID} className="qm-marks-ui qm-book-marks" aria-label={marks.yourMarks} />
        )}
        {children}
        <h2>Formla</h2>
        <p className="qm-contents-app">
          <a href={libraryHref(locale)}>{sections.library}</a>
          <a href={`/${locale}/dashboard`}>{sections.dashboard}</a>
          <a href={`/${locale}/account`}>{account}</a>
        </p>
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
  // The icons go while the student reads on, and come back on the way up. Where the page goes by itself, as after a reload, they are there.
  const bar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let last = window.scrollY;
    const scrolled = () => {
      const y = window.scrollY;
      if (Math.abs(y - last) < 6) return;
      bar.current?.toggleAttribute('data-away', y > last && y > TOP_PX && !isHolding());
      last = y;
    };
    window.addEventListener('scroll', scrolled, { passive: true });
    return () => window.removeEventListener('scroll', scrolled);
  }, []);
  return (
    <div className="qm-reader">
      <a href="#qm-book-article" className="qm-skip-link">
        {m.skip}
      </a>
      <div ref={bar} className="qm-reader-bar">
        <button type="button" className="qm-reader-icon qm-reader-contents" popoverTarget={CONTENTS_ID}>
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M4 7h16M4 12h16M4 17h10" />
          </svg>
          <span>{m.contents}</span>
        </button>
        {owner === undefined ? null : <span id={TOOLS_ID} className="qm-marks-ui" />}
        <a href={libraryHref(locale)} className="qm-reader-icon">
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
          <span>{m.closeBook}</span>
        </a>
      </div>
      <Contents locale={locale} book={book} current={entry.id} owner={owner}>
        <h2>{m.size}</h2>
        <p className="qm-contents-size">
          {sizeButton(-1, m.smaller, 'A−')}
          {sizeButton(1, m.larger, 'A+')}
          <span role="status">{changed ? m.textSize(size) : null}</span>
        </p>
      </Contents>
      <article ref={article} id="qm-book-article" tabIndex={-1} style={{ '--qm-book-size': size / 100 } as CSSProperties}>
        <h1 lang={book.lang}>
          {entry.number ? <span>{entry.number} </span> : null}
          {entry.title}
        </h1>
        {children}
        <Pager locale={locale} book={book} current={entry.id} />
        <AboutBook book={book} section={entry} locale={locale} />
      </article>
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
