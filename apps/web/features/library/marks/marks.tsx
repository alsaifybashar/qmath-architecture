'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { SignInPrompt } from '../../../components/shell/sign-in-prompt';
import { problemText, TextEditor } from '../../notes/editor';
import type { ExtrasProps } from '../extras';
import { FOLDED, findPlace, holdPlace } from '../place';
import { COLOURS, TIMEOUT_MS, marksApi, reasonOf, type Colour } from './api';
import { Kind, MarkText } from './card';
import './marks.css';
import { markMessages } from './messages';
import { blockRangesOf, blocksOf, locate, passageOf, quoteNodes, rangeOf, type Passage } from './passage';
import { isStored, isWaiting, newMark, stillWaiting, useMarks, waitingMarks, type MyMark } from './use-marks';

/** Where the reader has room for what belongs to the marks. */
export const TOOLS_ID = 'qm-marks-tools';
export const PANEL_ID = 'qm-book-marks';
/** The same as in marks.css: the choices stand at the edge of the screen, away from the finger and the menu of the phone. */
const DOCKED = '(max-width: 47.99rem), (pointer: coarse)';
/** The handles below a selection, and the phone's own menu above it. */
const HANDLE_PX = 32;
const MENU_PX = 64;
/** Enough for "Comment" and "Close" on a narrow phone. The choices scroll when a large text leaves no more room beside the selection. */
const ROW_PX = 176;
const SETTLE_MS = 250;

interface Open {
  /** As it was when it was opened: a new one is in the list only from the first letter of its comment, or when it is saved. */
  mark: MyMark;
  /** All marks at the place of the click, when there are several. */
  here: string[];
  writing: boolean;
  focus: boolean;
  back: HTMLElement | null;
}
type Flash = { text: string; undo?: MyMark };

const samePassage = (a: Passage, b: Passage) => a.startBlock === b.startBlock && a.startOffset === b.startOffset && a.endBlock === b.endBlock && a.endOffset === b.endOffset;
const isShown = (el: Element | null | undefined) => el !== null && el !== undefined && el.isConnected && el.getClientRects().length > 0;
const blockButton = (block: Element | null | undefined) => block?.querySelector<HTMLElement>(':scope > .qm-block-button');

/** The student's marks over the finished text of a section. A visitor only reads. */
export function SectionMarks({ owner, ...props }: ExtrasProps & { owner: string | undefined }) {
  return owner === undefined ? null : <Marks key={`${owner}:${props.section.id}`} owner={owner} {...props} />;
}

function Marks({ locale, book, section, text, owner }: ExtrasProps & { owner: string }) {
  const m = markMessages(locale);
  const at = useMemo(() => ({ bookId: book.id, edition: book.edition, sectionId: section.id }), [book, section]);
  const my = useMarks(owner, at);
  const [open, setOpen] = useState<Open>();
  const [flash, setFlash] = useState<Flash>();
  const [dismissed, setDismissed] = useState('');
  const [sending, setSending] = useState(false);
  const [said, setSaid] = useState('');
  const [tapped, setTapped] = useState<Element>();
  const [elsewhere, setElsewhere] = useState(0);
  /** A button of the notice was pressed, perhaps for a mark. It goes away with the notice. */
  const pressed = useRef<{ mark: MyMark | undefined } | undefined>(undefined);
  const picker = useRef<HTMLDivElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  const marksButton = useRef<HTMLButtonElement>(null);
  const bookmarkButton = useRef<HTMLButtonElement>(null);

  // The text and the place of a mark never change, so each is looked for once.
  const places = useRef(new Map<string, { passage: Passage; range: Range; drawn: Range[]; nodes: (string | Element)[] } | undefined>());
  const placeOf = (mark: MyMark) => {
    if (!places.current.has(mark.key)) {
      const passage = locate(text, mark, book.edition);
      const range = passage && rangeOf(text, passage);
      places.current.set(mark.key, passage && range && { passage, range, drawn: blockRangesOf(text, passage), nodes: quoteNodes(text, passage) });
    }
    return places.current.get(mark.key);
  };
  const ordered = [...my.marks].sort((a, b) => {
    const [x, y] = [placeOf(a)?.range, placeOf(b)?.range];
    return x && y ? x.compareBoundaryPoints(Range.START_TO_START, y) : Number(!x) - Number(!y);
  });
  const current = open && (my.marks.find((mark) => mark.key === open.mark.key) ?? open.mark);
  const isNew = current?.unsaved === 'draft';
  const writing = open !== undefined && (open.writing || my.marks.includes(current as MyMark));

  const openMark = (mark: MyMark, more: Partial<Open> = {}) => {
    setTapped(undefined);
    setSaid('');
    setOpen({ mark, here: [], writing: false, focus: false, back: null, ...more });
  };
  const openPassage = (passage: Passage, more: Partial<Open> = {}) => {
    const known = my.marks.find((mark) => {
      const place = placeOf(mark);
      return place && samePassage(place.passage, passage);
    });
    openMark(known ?? newMark(text, passage, at), more);
  };
  const openBlock = (block: Element, more: Partial<Open> = {}) => {
    const all = document.createRange();
    all.selectNodeContents(block);
    const passage = passageOf(text, all);
    if (passage) openPassage(passage, more);
  };
  /** The focus never falls to the page when what has it goes away. */
  const focusAt = (mark: MyMark | undefined, back: HTMLElement | null = null) => {
    const block = mark && document.getElementById(placeOf(mark)?.passage.startBlock ?? '');
    [back, blockButton(block), marksButton.current, bookmarkButton.current].find(isShown)?.focus({ preventScroll: true });
  };
  const close = () => {
    if (!open) return;
    if (picker.current?.contains(document.activeElement)) focusAt(current, open.back);
    const selection = getSelection();
    if (selection && !selection.isCollapsed && text.contains(selection.anchorNode)) selection.removeAllRanges();
    setOpen(undefined);
  };

  const choose = (colour: Colour) => {
    if (!open || !current) return;
    if (!isNew) {
      void my.recolour(current.key, colour).then((problem) => problem && setFlash({ text: problem.status === 401 ? m.signedOut : problemText(problem, locale, m.colourFailed) }));
      setSaid(m.marked(m.colours[colour]));
      if (!current.draft) close();
    } else if (writing) {
      setOpen({ ...open, mark: { ...open.mark, colour } });
      if (my.get(current.key)) my.put({ ...current, colour });
    } else {
      my.put({ ...current, colour, unsaved: 'sent', busy: true });
      void my.save(current.key);
      setSaid(m.marked(m.colours[colour]));
      close();
    }
  };
  const remove = (mark: MyMark) => {
    setOpen(undefined);
    setFlash({ text: m.removed, undo: mark });
    void my.remove(mark).then((problem) => {
      if (!problem) return;
      setFlash({ text: problem.status === 401 ? m.signedOut : reasonOf(problem) === 'COMMENT_CHANGED' ? m.removeChanged : problemText(problem, locale, m.removeFailed) });
    });
  };
  const show = (mark: MyMark, back: HTMLElement | null) => {
    const panel = document.getElementById(PANEL_ID);
    panel?.hidePopover?.();
    const place = placeOf(mark);
    const block = document.getElementById(place?.passage.startBlock ?? '');
    if (place && block) {
      const offset = window.innerHeight / 4;
      holdPlace({ id: block.id, offset, height: 0 });
      // Now that the browser has laid it out: a mark far down in a long paragraph.
      const inside = place.range.getBoundingClientRect().top - block.getBoundingClientRect().top;
      if (inside > offset) holdPlace({ id: block.id, offset: offset - inside, height: 0 });
    }
    openMark(mark, { focus: true, back });
  };
  const toggleBookmark = async () => {
    const on = my.bookmark === undefined;
    setSending(true);
    const problem = await my.toggleBookmark();
    setSending(false);
    if (problem) setFlash({ text: problem.status === 401 ? m.signedOut : problemText(problem, locale, m.bookmarkFailed) });
    else setSaid(on ? m.bookmarkOn : m.bookmarkOff);
  };

  // --- what the student does in the text ---
  const settled = () => {
    const selection = getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
    const passage = passageOf(text, selection.getRangeAt(0));
    if (!passage) return;
    const place = current && placeOf(current);
    if (place && samePassage(place.passage, passage)) return;
    openPassage(passage);
  };
  const clicked = (event: MouseEvent, touch: boolean) => {
    const target = event.target as Element;
    if (target.closest('.qm-marks-ui')) return;
    const block = text.contains(target) ? target.closest('[data-block]') : null;
    const button = target.closest<HTMLElement>('.qm-block-button');
    if (block && button) return openBlock(block, { focus: true, back: button });
    if (getSelection()?.isCollapsed === false) return;
    const was = open !== undefined || tapped !== undefined;
    close();
    setTapped(undefined);
    if (!block || target.closest('a, button, summary')) return;
    const size = (mark: MyMark) => placeOf(mark)?.range.toString().length ?? 0;
    const here = my.marks
      .filter((mark) => {
        const range = placeOf(mark)?.range;
        if (!range?.intersectsNode(target)) return false;
        return [...range.getClientRects()].some((r) => event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom);
      })
      .sort((a, b) => size(a) - size(b));
    if (here[0]) openMark(here[0], { here: here.map((mark) => mark.key) });
    else if (touch && !was) setTapped(block);
  };
  const latest = useRef({ settled, clicked, close });
  useLayoutEffect(() => void (latest.current = { settled, clicked, close }));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pointer = 'mouse';
    let pressed = false;
    // A phone changes the selection by its handles for a long time and says nothing else, so it counts once it stands still.
    const later = () => {
      clearTimeout(timer);
      if (!pressed) timer = setTimeout(() => latest.current.settled(), SETTLE_MS);
    };
    const down = (e: PointerEvent) => {
      pointer = e.pointerType;
      pressed = pointer === 'mouse';
    };
    const up = () => {
      if (pressed) {
        pressed = false;
        later();
      }
    };
    const click = (e: MouseEvent) => latest.current.clicked(e, pointer === 'touch');
    const key = (e: KeyboardEvent) => void (e.key === 'Escape' && latest.current.close());
    document.addEventListener('selectionchange', later);
    document.addEventListener('pointerdown', down, true);
    window.addEventListener('pointerup', up, true);
    window.addEventListener('pointercancel', up, true);
    // Before React: it takes a button that was pressed out of the page before the event gets here.
    document.addEventListener('click', click, true);
    document.addEventListener('keydown', key);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', later);
      document.removeEventListener('pointerdown', down, true);
      window.removeEventListener('pointerup', up, true);
      window.removeEventListener('pointercancel', up, true);
      document.removeEventListener('click', click, true);
      document.removeEventListener('keydown', key);
    };
  }, []);

  // --- a button in each paragraph, for the keyboard and for a screen reader ---
  useEffect(() => {
    const buttons = blocksOf(text).map((block) => {
      const button = document.createElement('button');
      Object.assign(button, { type: 'button', className: 'qm-block-button', lang: locale, tabIndex: -1 });
      block.append(button);
      return button;
    });
    // One stop for the Tab key, in the paragraph on the screen; the arrows go on to the others.
    let stop = buttons[0];
    const stopAt = (button: HTMLButtonElement | null | undefined) => {
      if (!button || button === stop) return;
      if (stop) stop.tabIndex = -1;
      (stop = button).tabIndex = 0;
    };
    if (stop) stop.tabIndex = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scrolled = () => {
      setTapped(undefined);
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (document.activeElement !== stop) stopAt(blockButton(document.getElementById(findPlace(text)?.id ?? '')) as HTMLButtonElement | null);
      }, SETTLE_MS);
    };
    const arrows = (e: KeyboardEvent) => {
      const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      const from = buttons.indexOf(e.target as HTMLButtonElement);
      if (by === undefined || from < 0) return;
      e.preventDefault();
      for (let i = from + by; buttons[i]; i += by) {
        if (buttons[i]?.closest(FOLDED)) continue;
        stopAt(buttons[i]);
        return stop?.focus();
      }
    };
    window.addEventListener('scroll', scrolled, { passive: true });
    text.addEventListener('keydown', arrows);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('scroll', scrolled);
      text.removeEventListener('keydown', arrows);
      for (const button of buttons) button.remove();
    };
  }, [text, locale]);
  useEffect(() => {
    tapped?.setAttribute('data-tapped', '');
    return () => tapped?.removeAttribute('data-tapped');
  }, [tapped]);

  // --- how the marks look, and what a screen reader hears of them ---
  const openPlace = current && placeOf(current);
  const openRange = openPlace?.range;
  useEffect(() => {
    const blocks = blocksOf(text);
    const names = new Map<Element, Set<string>>();
    for (const mark of my.marks) {
      const passage = placeOf(mark)?.passage;
      const from = blocks.findIndex((b) => b.id === passage?.startBlock);
      const to = blocks.findIndex((b) => b.id === passage?.endBlock);
      if (from >= 0) for (const block of blocks.slice(from, to + 1)) names.set(block, (names.get(block) ?? new Set()).add(m.colours[mark.colour ?? 'important']));
    }
    for (const block of blocks) {
      const colours = names.get(block);
      blockButton(block)?.setAttribute('aria-label', colours ? `${m.markParagraph}. ${m.hasMarks([...colours].join(', '))}` : m.markParagraph);
    }
    // Without it the list of marks still works.
    if (!('highlights' in CSS)) return;
    for (const colour of COLOURS) {
      const highlight = new Highlight();
      // One by one: as arguments, the ranges of very many long marks are too many for one call.
      for (const mark of my.marks) if (mark.colour === colour) for (const range of placeOf(mark)?.drawn ?? []) highlight.add(range);
      CSS.highlights.set(`qm-${colour}`, highlight);
    }
    CSS.highlights.set('qm-picked', Object.assign(new Highlight(...(openPlace?.drawn ?? [])), { priority: 1 }));
    return () => {
      for (const name of [...COLOURS, 'picked']) CSS.highlights.delete(`qm-${name}`);
    };
  }, [text, my.marks.map((mark) => `${mark.key}${mark.colour}`).join(), openPlace, m]);

  // --- where the choices stand ---
  useLayoutEffect(() => {
    const box = picker.current;
    if (!box) return;
    // Below zero when the bar has scrolled away with the page.
    const line = Math.max(0, document.querySelector('.qm-reader-bar')?.getBoundingClientRect().bottom ?? 0);
    const rects = openRange ? [...openRange.getClientRects()].filter((r) => r.width > 0 && r.bottom > line && r.top < window.innerHeight) : [];
    const [first, last] = [rects[0], rects.at(-1)];
    box.removeAttribute('data-at');
    box.style.removeProperty('--qm-room');
    if (!first || !last) return box.setAttribute('data-at', 'edge');
    const { height, width, bottom } = box.getBoundingClientRect();
    if (matchMedia(DOCKED).matches) {
      // At the bottom, or below the bar when the selection is there. Not while writing: the keyboard comes from below.
      if (writing) return;
      const under = bottom - last.bottom - HANDLE_PX;
      const over = first.top - MENU_PX - line;
      const atTop = height > under && over > under;
      if (atTop) {
        box.setAttribute('data-at', 'top');
        box.style.setProperty('--qm-y', `${line}px`);
      }
      return box.style.setProperty('--qm-room', `${Math.max(atTop ? over : under, ROW_PX)}px`);
    }
    const under = last.bottom + 10;
    const isUnder = under + height < window.innerHeight;
    const y = isUnder ? under : first.top - 10 - height > line ? first.top - 10 - height : window.innerHeight - height - 10;
    const base = (box.offsetParent ?? document.body).getBoundingClientRect();
    box.style.setProperty('--qm-x', `${Math.max(8, Math.min(window.innerWidth - width - 16, last.left)) - base.left}px`);
    box.style.setProperty('--qm-y', `${y - base.top}px`);
    // A figure that comes late, or another size of the text, moves the words on the page. The box goes with the block beside it, by no more than
    // that: it is not placed anew, as it would then jump when the student has scrolled since.
    const edge = isUnder ? last : first;
    const isBeside = (range: Range) => {
      const r = range.getBoundingClientRect();
      return r.top < edge.bottom && r.bottom > edge.top;
    };
    const beside = (isUnder ? openPlace?.drawn.findLast(isBeside) : openPlace?.drawn.find(isBeside)) ?? openRange;
    if (!beside) return;
    const onPage = () => beside.getBoundingClientRect()[isUnder ? 'bottom' : 'top'] - (box.offsetParent ?? document.body).getBoundingClientRect().top;
    const gap = y - base.top - onPage();
    const size = new ResizeObserver(() => box.style.setProperty('--qm-y', `${onPage() + gap}px`));
    size.observe(text);
    return () => size.disconnect();
  }, [openPlace, writing, text]);
  // The keyboard of a phone lies over the page, and over what stands at its bottom.
  const isOpen = open !== undefined;
  useEffect(() => {
    const view = window.visualViewport;
    if (!isOpen || !view) return;
    const fit = () => picker.current?.style.setProperty('--qm-keyboard', `${Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop))}px`);
    fit();
    view.addEventListener('resize', fit);
    view.addEventListener('scroll', fit);
    return () => {
      view.removeEventListener('resize', fit);
      view.removeEventListener('scroll', fit);
    };
  }, [isOpen]);
  useEffect(() => {
    if (open?.focus) (picker.current?.querySelector<HTMLElement>('[aria-pressed="true"]') ?? picker.current?.querySelector('button'))?.focus({ preventScroll: true });
  }, [open?.mark.key, open?.focus]);
  useEffect(() => {
    if (flash?.undo) undo.current?.focus({ preventScroll: true });
  }, [flash]);

  // --- the place for "Continue reading", once for each section that is opened ---
  useEffect(() => {
    void marksApi.savePosition(owner, at.bookId, at.sectionId).then((got) => {
      const text = got.ok ? undefined : got.problem.extra?.['limit'] === undefined ? undefined : got.problem.message?.[locale];
      if (text) setFlash({ text });
    });
  }, [owner, at, locale]);

  // --- what the server does not have ---
  const unsaved = my.marks.filter(isWaiting);
  const waiting = unsaved.filter((mark) => (!mark.busy || sending) && mark.key !== open?.mark.key);
  const isLost = unsaved.some((mark) => !isStored(owner, mark));
  useEffect(() => {
    if (!isLost) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [isLost]);
  // Another section can have been left before its mark was saved. At first that save can still be under way, so a mark is told of only when it is
  // missing after the time limit of a request. Later the answer can still change, so it is asked for again, each time after twice as long.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    let wait = 0;
    const check = async () => {
      const others = waitingMarks(owner).filter((mark) => mark.bookId !== at.bookId || mark.sectionId !== at.sectionId);
      const got = others.length > 0 ? await marksApi.all(owner) : undefined;
      if (!live) return;
      const left = got?.ok ? stillWaiting(owner, others, got.body.items).length : others.length;
      if (wait > 0) setElsewhere(left);
      wait = wait * 2 || TIMEOUT_MS;
      if (left > 0) timer = setTimeout(() => void check(), wait);
    };
    void check();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [owner, at]);
  const saveAll = async () => {
    setSending(true);
    for (const { key } of waiting) {
      const got = await my.save(key);
      if (!got.ok && got.problem.status !== 409 && got.problem.status !== 404) break;
    }
    setSending(false);
    if (loadProblem) void my.load();
  };
  const loadProblem = typeof my.state === 'object' ? my.state : undefined;
  const failedOne = waiting.find((mark) => mark.problem);
  const problem = failedOne?.problem ?? (waiting.length > 0 ? undefined : loadProblem);
  const changedOne = reasonOf(failedOne?.problem) === 'COMMENT_CHANGED' ? failedOne : undefined;
  const kept = isLost ? m.editor.notKept : m.editor.kept;
  const notice = flash
    ? flash.text
    : sending && waiting.length > 0
      ? m.saving
      : problem?.status === 401
        ? m.signedOut
        : failedOne?.problem
          ? `${changedOne ? m.commentChanged : failedOne.problem.status === 404 ? m.gone : problemText(failedOne.problem, locale, m.failed(waiting.length))} ${kept}`
          : waiting.length > 0
            ? `${m.waiting(waiting.length)} ${kept}`
            : loadProblem ? problemText(loadProblem, locale, m.loadFailed) : my.slow && m.loadSlow;
  const more = flash || elsewhere === 0 ? undefined : m.elsewhere(elsewhere);
  const all = [notice, more].filter(Boolean).join(' ');
  const noticed = all !== '' && (flash || all !== dismissed);
  useEffect(() => {
    if (noticed || !pressed.current) return;
    const { mark } = pressed.current;
    pressed.current = undefined;
    if (document.activeElement === document.body) focusAt(mark);
  }, [noticed]);
  const signIn = !flash && problem?.status === 401;

  const list = (
    <>
      <header>
        <h2>{m.yourMarks}</h2>
        <button type="button" className="qm-button-quiet" popoverTarget={PANEL_ID} popoverTargetAction="hide">
          {m.close}
        </button>
      </header>
      <a className="qm-book-find" href={`/${locale}/notes`}>
        {m.allNotes}
      </a>
      {ordered.length > 0 ? (
        <ul>
          {ordered.map((mark) => (
            <li key={mark.key}>
              <button type="button" className="qm-mark-card" onClick={(e) => show(mark, e.currentTarget)}>
                <MarkText mark={mark} text={mark.draft?.text ?? mark.comment} nodes={placeOf(mark)?.nodes} changed={!placeOf(mark)} state={isWaiting(mark) && (mark.busy ? m.saving : m.notSaved)} lang={book.lang} locale={locale} />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {loadProblem ? (
        <>
          <p>{loadProblem.status === 401 ? m.signedOut : problemText(loadProblem, locale, m.loadFailed)}</p>
          {loadProblem.status === 401 ? null : (
            <button type="button" onClick={() => void my.load()}>
              {m.retry}
            </button>
          )}
        </>
      ) : ordered.length === 0 ? (
        <p>{my.slow ? m.loadSlow : my.state === 'loading' ? m.loading : m.none}</p>
      ) : null}
    </>
  );
  const tools = document.getElementById(TOOLS_ID);
  const panel = document.getElementById(PANEL_ID);
  const index = open && current ? open.here.indexOf(current.key) : -1;

  return (
    <>
      {tools
        ? createPortal(
            <>
              <button ref={marksButton} type="button" className="qm-marks-open" popoverTarget={PANEL_ID}>
                {m.marks(my.state === 'ok' || ordered.length > 0 ? ordered.length : undefined)}
              </button>
              <button ref={bookmarkButton} type="button" className="qm-reader-bookmark" aria-pressed={my.bookmark !== undefined} aria-disabled={sending || my.state === 'loading'} onClick={() => void (sending || my.state === 'loading' || toggleBookmark())}>
                <svg aria-hidden="true" viewBox="0 0 16 20">
                  <path d="M2 2h12v16l-6-5-6 5z" />
                </svg>
                <span>{m.bookmark}</span>
              </button>
            </>,
            tools,
          )
        : null}
      {panel ? createPortal(list, panel) : null}
      <span role="status" className="qm-reader-size">
        {said}
      </span>
      {tapped && !open ? (
        <button type="button" className="qm-marks-ui qm-mark-tap" onClick={() => openBlock(tapped)}>
          {m.markParagraph}
        </button>
      ) : null}
      {open && current ? (
        <div ref={picker} className="qm-marks-ui qm-mark-picker" role="dialog" aria-label={m.choices}>
          <div className="qm-mark-colours">
            {COLOURS.map((colour) => (
              // The press must not take the selection away.
              <button key={colour} type="button" aria-pressed={current.colour === colour && (!isNew || writing)} onMouseDown={(e) => e.preventDefault()} onClick={() => choose(colour)}>
                <Kind colour={colour} locale={locale} />
              </button>
            ))}
          </div>
          {index >= 0 && open.here.length > 1 ? (
            <button
              type="button"
              className="qm-button-quiet"
              onClick={() => {
                const next = my.get(open.here[(index + 1) % open.here.length] ?? '');
                if (next) setOpen({ ...open, mark: next });
              }}
            >
              {m.nextHere(index + 1, open.here.length)}
            </button>
          ) : null}
          {placeOf(current) ? null : <p>{m.textChanged}</p>}
          {writing ? (
            <TextEditor
              key={current.key}
              locale={locale}
              m={m.editor}
              rows={3}
              autoFocus={isNew && open.writing}
              saved={{ text: current.comment, version: current.version }}
              drafts={{
                load: () => my.get(current.key)?.draft,
                keep: (draft) => my.put({ ...(my.get(current.key) ?? current), draft }, false),
                drop: () => {
                  const mark = my.get(current.key);
                  if (mark?.unsaved === 'draft') my.drop(mark);
                  else if (mark?.draft) my.put({ ...mark, draft: undefined }, false);
                },
                kept: () => {
                  const mark = my.get(current.key);
                  return mark && isStored(owner, mark) ? mark.draft?.text : undefined;
                },
              }}
              save={(comment, version) => {
                if (!my.get(current.key)) my.put(current);
                return my.comment(current.key, comment, version);
              }}
              reload={async () => {
                const got = await my.load();
                // As the server gave it: the one here can be busy with another change, and keep its older text until then.
                const mark = got.ok ? (got.body.find((a) => a.annotationId === my.get(current.key)?.annotationId) ?? my.get(current.key)) : undefined;
                return !got.ok ? got : mark ? { ok: true, status: 200, body: { text: mark.comment, version: mark.version } } : { ok: false, problem: { status: 404 } };
              }}
              onSaved={(_, done) => {
                if (!done) return;
                setSaid(m.saved);
                close();
              }}
            >
              {open.writing ? null : (
                <button type="button" aria-disabled={current.busy === true} onClick={() => void (current.busy || remove(current))}>
                  {m.remove}
                </button>
              )}
              <button type="button" onClick={close}>
                {m.close}
              </button>
            </TextEditor>
          ) : (
            <div className="qm-actions">
              <button type="button" className="qm-button" onMouseDown={(e) => e.preventDefault()} onClick={() => setOpen({ ...open, writing: true })}>
                {m.comment}
              </button>
              <button type="button" onClick={close}>
                {m.close}
              </button>
            </div>
          )}
        </div>
      ) : null}
      <div role="status" className="qm-marks-ui qm-mark-notice" data-open={isOpen || undefined}>
        {!noticed ? null : (
          <>
            {signIn ? <SignInPrompt locale={locale} message={waiting.length > 0 ? `${m.signedOut} ${kept}` : m.signedOut} /> : notice ? <p>{notice}</p> : null}
            {more ? (
              <p>
                {more} <a href={`/${locale}/notes`}>{m.toNotes}</a>
              </p>
            ) : null}
            <p className="qm-actions">
              {flash?.undo ? (
                <button
                  ref={undo}
                  type="button"
                  onClick={() => {
                    const mark = flash.undo as MyMark;
                    pressed.current = { mark };
                    setFlash(undefined);
                    void my.restore(mark);
                  }}
                >
                  {m.undo}
                </button>
              ) : flash || signIn || !notice || notice === m.loadSlow ? null : changedOne ? (
                <button type="button" onClick={() => show(changedOne, marksButton.current)}>
                  {m.open}
                </button>
              ) : waiting.length > 0 ? (
                <button type="button" aria-disabled={sending} onClick={() => {
                    if (sending) return;
                    pressed.current = { mark: waiting[0] };
                    void saveAll();
                  }}>
                  {failedOne && failedOne.problem?.status !== 404 ? m.retry : m.saveNow}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    pressed.current = { mark: undefined };
                    void my.load();
                  }}
                >
                  {m.retry}
                </button>
              )}
              <button
                type="button"
                className="qm-button-quiet"
                onClick={() => {
                  pressed.current = { mark: flash?.undo ?? waiting[0] };
                  setDismissed(flash ? dismissed : all);
                  setFlash(undefined);
                }}
              >
                {m.close}
              </button>
            </p>
          </>
        )}
      </div>
    </>
  );
}
