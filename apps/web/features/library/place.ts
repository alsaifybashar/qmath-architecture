/** Where the student is in a section: a block and its distance from the bar. Not pixels of the page, which change with the text size, the width and what has been laid out. */
export interface Place {
  id: string;
  offset: number;
  height: number;
}

const HANDOFF = 'qm:book-place';
const SETTLE_MS = 600;
const FONTS_MS = 5000;

const isPlace = (v: unknown): v is Place => {
  const p = v as Partial<Place> | null | undefined;
  return typeof p?.id === 'string' && Number.isFinite(p.offset) && Number.isFinite(p.height);
};
/** The text is hidden above this line. */
const lineOf = () => document.querySelector<HTMLElement>('.qm-reader-bar')?.offsetHeight ?? 0;

/** The blocks on the screen in reading order. It looks only into what is on the screen, so the browser lays out nothing else for it. */
function visibleBlocks(parent: Element, line: number): Element[] {
  return [...parent.children].flatMap((el) => {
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
  const blocks = text.querySelectorAll('[data-block]');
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
export function holdPlace(place: Place, done?: () => void): boolean {
  held?.stop();
  const el = document.getElementById(place.id);
  if (!el) return false;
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
    else {
      stop();
      done?.();
    }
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

/**
 * Keeps the place in the entry of the browser's history, for Back, Forward and reload, and hands it over to the same section in the other
 * language. `show` goes to the part that the address names, for an entry without a place.
 */
export function followPlace(text: HTMLElement, sectionId: string, show: () => void): () => void {
  // Next.js reloads the page on Back to an entry that lacks its own fields, as the entry of a link inside the section does.
  const base: unknown = history.state;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    const qmPlace = findPlace(text);
    if (!qmPlace) return;
    try {
      history.replaceState({ ...(base as object | null), ...(history.state as object | null), qmPlace }, '');
    } catch {
      /* Safari refuses more than 100 changes in 30 seconds. The next one counts. */
    }
  };
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(save, 400);
  };
  const onClick = (event: MouseEvent) => {
    const link = (event.target as Element).closest?.('a');
    if (!link) return;
    save();
    if (!link.hreflang || event.ctrlKey || event.metaKey || event.shiftKey) return;
    try {
      sessionStorage.setItem(HANDOFF, JSON.stringify({ sectionId, place: findPlace(text) }));
    } catch {
      /* The section then opens at its start. */
    }
  };
  const back = (state: unknown) => {
    const place = placeOf(state);
    return place !== undefined && holdPlace(place, save);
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
  if (!back(base) && !back(takeHandoff(sectionId))) show();
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('pagehide', save);
  window.addEventListener('popstate', onPopState);
  window.addEventListener('hashchange', onHashChange);
  document.addEventListener('click', onClick, true);
  return () => {
    clearTimeout(timer);
    held?.stop();
    history.scrollRestoration = restoration;
    window.removeEventListener('scroll', later);
    window.removeEventListener('pagehide', save);
    window.removeEventListener('popstate', onPopState);
    window.removeEventListener('hashchange', onHashChange);
    document.removeEventListener('click', onClick, true);
  };
}

function takeHandoff(sectionId: string): { qmPlace: unknown } | undefined {
  try {
    const kept = JSON.parse(sessionStorage.getItem(HANDOFF) ?? 'null') as { sectionId?: unknown; place?: unknown } | null;
    sessionStorage.removeItem(HANDOFF);
    return kept?.sectionId === sectionId ? { qmPlace: kept.place } : undefined;
  } catch {
    return undefined;
  }
}
