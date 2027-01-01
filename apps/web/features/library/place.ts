/** Where the student is in a section: a block and its distance from the bar. Not pixels of the page, which change with the text size, the width and what has been laid out. */
export interface Place {
  id: string;
  offset: number;
  height: number;
}

/** In a fold that is not open. */
export const FOLDED = 'details:not([open]) > :not(summary)';
const SETTLE_MS = 600;
const FONTS_MS = 5000;

const isPlace = (v: unknown): v is Place => {
  const p = v as Partial<Place> | null | undefined;
  return typeof p?.id === 'string' && Number.isFinite(p.offset) && Number.isFinite(p.height);
};
/** The text is hidden above this line. */
const lineOf = () => {
  const bar = document.querySelector<HTMLElement>('.qm-reader-bar');
  // With a very large text it scrolls away with the page (library.css).
  return !bar || getComputedStyle(bar).position === 'static' ? 0 : bar.offsetHeight;
};

/** The blocks on the screen in reading order. It looks only into what is on the screen, so the browser lays out nothing else for it. */
function visibleBlocks(parent: Element, line: number): Element[] {
  return [...parent.children].flatMap((el) => {
    if (el.matches(FOLDED)) return [];
    const { top, bottom, height } = el.getBoundingClientRect();
    if (height === 0 || bottom <= line || top >= window.innerHeight) return [];
    if (el.matches('[data-block]')) return [el];
    const inside = visibleBlocks(el, line);
    return inside.length === 0 && el.id ? [el] : inside;
  });
}

let held: { place: Place; stop: () => void } | undefined;

/** The first block that begins on the upper half of the screen, else the one that fills it. */
export function findPlace(text: HTMLElement): Place | undefined {
  if (held) return held.place;
  const line = lineOf();
  const visible = visibleBlocks(text, line);
  const begins = visible.find((el) => {
    const { top } = el.getBoundingClientRect();
    return top >= line && top < line + window.innerHeight / 2;
  });
  const blocks = [...text.querySelectorAll('[data-block]')].filter((b) => !b.closest(FOLDED));
  const el = begins ?? visible[0] ?? (text.getBoundingClientRect().bottom <= line ? blocks[blocks.length - 1] : blocks[0]);
  if (!el) return undefined;
  const { top, height } = el.getBoundingClientRect();
  return { id: el.id, offset: top - line, height };
}

/** How far the page has to scroll. Of a block that begins above the line, the same share stays hidden when its height changes. */
export function distance(place: Place, now: { top: number; height: number }, line: number): number {
  const hidden = Math.max(0, -place.offset);
  const inside = Math.min(hidden, place.height);
  const offset = hidden === 0 ? place.offset : -((place.height > 0 ? (inside * now.height) / place.height : 0) + hidden - inside);
  return now.top - line - offset;
}

/**
 * Puts the block back, and holds it while fonts and the parts around it get their real heights. The student's own scrolling ends that at once.
 * Not left to the scroll anchoring of the browser: Safari has none.
 */
export function holdPlace(place: Place): boolean {
  held?.stop();
  const el = document.getElementById(place.id);
  if (!el) return false;
  for (let box: HTMLElement | null = el; box; box = box.parentElement) {
    if (box instanceof HTMLDetailsElement) box.open = true;
    // A box that the browser leaves out (library.css) has a made-up height, which is less than the way down to a block inside it.
    if (box.matches('.bk-section > *')) box.style.contentVisibility = 'visible';
  }
  const start = performance.now();
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const) window.removeEventListener(type, byStudent);
    held = undefined;
  };
  const byStudent = (event: Event) => {
    // A press beside the page is on the scrollbar.
    if (event.type === 'pointerdown' && event.target !== document.documentElement) return;
    if (event instanceof KeyboardEvent && !/^(Arrow|Page|Home|End|Tab)/.test(event.key) && (event.key !== ' ' || (event.target as Element).closest?.('button, summary'))) return;
    stop();
  };
  const step = () => {
    const by = distance(place, el.getBoundingClientRect(), lineOf());
    if (Math.abs(by) >= 1) window.scrollBy(0, by);
    const time = performance.now() - start;
    if (time < SETTLE_MS || (document.fonts?.status === 'loading' && time < FONTS_MS)) frame = requestAnimationFrame(step);
    else stop();
  };
  held = { place, stop };
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const) window.addEventListener(type, byStudent, { passive: true });
  step();
  return true;
}

export const placeOf = (state: unknown): Place | undefined => {
  const place = (state as { qmPlace?: unknown } | null)?.qmPlace;
  return isPlace(place) ? place : undefined;
};

const foldsOf = (text: HTMLElement) => [...text.querySelectorAll('details')];
/** The folds that the student had open, by their order in the text: most of them stand outside the block that is the place. */
function openFolds(text: HTMLElement, state: unknown) {
  const open = (state as { qmOpen?: unknown } | null)?.qmOpen;
  if (Array.isArray(open)) for (const [i, fold] of foldsOf(text).entries()) if (open.includes(i)) fold.open = true;
}

/**
 * Keeps the place and the open folds in the entry of the browser's history, for Back, Forward and reload. `show` goes to the part that the address names, for an
 * entry without a place.
 */
export function followPlace(text: HTMLElement, show: () => void): () => void {
  // Next.js reloads the page on Back to an entry that lacks its own fields, as the entry of a link inside the section does.
  const base: unknown = history.state;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let saved = -Infinity;
  const save = () => {
    const qmPlace = findPlace(text);
    if (!qmPlace) return;
    const qmOpen = foldsOf(text).flatMap((fold, i) => (fold.open ? [i] : []));
    saved = performance.now();
    try {
      history.replaceState({ ...(base as object | null), ...(history.state as object | null), qmPlace, qmOpen }, '');
    } catch {
      /* Refused. The next one counts. */
    }
  };
  const after = (ms: number) => () => {
    clearTimeout(timer);
    // At most once a second, far below the 100 changes in 30 seconds that Safari allows.
    timer = setTimeout(save, Math.max(ms, saved + 1000 - performance.now()));
  };
  const later = after(400);
  const atOnce = after(0);
  const onClick = (event: MouseEvent) => {
    if ((event.target as Element).closest?.('a')) save();
  };
  const back = (state: unknown) => {
    const place = placeOf(state);
    if (place) openFolds(text, state);
    return place !== undefined && holdPlace(place);
  };
  const onPopState = (event: PopStateEvent) => {
    const place = placeOf(event.state);
    if (!place || !back(event.state)) return;
    // The next Tab goes on from here, not from the part that the student came back from.
    const el = document.getElementById(place.id);
    if (el && el.tabIndex < 0) el.tabIndex = -1;
    el?.focus({ preventScroll: true });
  };
  const onHashChange = () => {
    if (!placeOf(history.state)) show();
  };
  const restoration = history.scrollRestoration;
  history.scrollRestoration = 'manual';
  if (!back(base)) show();
  window.addEventListener('scroll', later, { passive: true });
  // A fold that opens or closes. The event does not bubble.
  text.addEventListener('toggle', atOnce, true);
  window.addEventListener('pagehide', save);
  window.addEventListener('popstate', onPopState);
  window.addEventListener('hashchange', onHashChange);
  document.addEventListener('click', onClick, true);
  return () => {
    clearTimeout(timer);
    held?.stop();
    history.scrollRestoration = restoration;
    window.removeEventListener('scroll', later);
    text.removeEventListener('toggle', atOnce, true);
    window.removeEventListener('pagehide', save);
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener('hashchange', onHashChange);
    document.removeEventListener('click', onClick, true);
  };
}
