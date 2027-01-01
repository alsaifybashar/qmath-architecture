'use client';

import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Locale } from '../../../i18n/config';
import { Contained } from '../../exercises/contained';
import { editionPath, isId } from '../books';
import type { ExtrasProps } from '../extras';
import { findPlace, holdPlace, placeOf } from '../place';
import { useBookFile } from '../use-book-file';
import './figures.css';

const Widget = lazy(() => import('./widget'));

/** `interactive.json` of docs/plans/library/format.md. */
interface Interactive {
  figures: { after: string; widget: unknown }[];
}
const isInteractive = (v: unknown): v is Interactive => {
  const figures = (v as Partial<Interactive> | null)?.figures;
  return Array.isArray(figures) && figures.every((f: Partial<Interactive['figures'][number]> | null) => isId(f?.after));
};

const LABEL = {
  en: (number?: string) => `Interactive figure by Formla, ${number ? `based on Figure ${number}` : 'with the numbers from the text around it'}.`,
  sv: (number?: string) => `Interaktiv figur av Formla, ${number ? `baserad på figur ${number}` : 'med talen från texten omkring'}.`,
};

function Left({ host }: { host: HTMLElement }) {
  useLayoutEffect(() => {
    host.hidden = true;
  }, [host]);
  return null;
}

/** Until the widget has its real height, the text below a figure keeps its place, also when the end of the figure is still on the screen. */
function keepTextBelow(host: HTMLElement): () => void {
  let isLoading = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // The browser then holds on to the text below, and not to the figure.
  host.style.overflowAnchor = 'none';
  const settled = () => {
    isLoading = false;
    host.style.overflowAnchor = '';
    host.style.minHeight = '';
  };
  const drawn = new MutationObserver(() => {
    if (!host.querySelector('.qm-widget')) return;
    drawn.disconnect();
    // Not before the browser has drawn the widget and the fonts of its formulas, which change its height.
    timer = setTimeout(async () => {
      await document.fonts?.ready;
      timer = setTimeout(settled, 100);
    }, 100);
  });
  drawn.observe(host, { childList: true, subtree: true });
  let { height } = host.getBoundingClientRect();
  const size = new ResizeObserver(() => {
    const now = host.getBoundingClientRect();
    if (now.top < 0 && now.top + height <= (isLoading ? window.innerHeight : 0)) window.scrollBy(0, now.height - height);
    height = now.height;
  });
  // Safari has no scroll anchoring.
  if (!CSS.supports('overflow-anchor', 'auto')) size.observe(host);
  return () => {
    clearTimeout(timer);
    drawn.disconnect();
    size.disconnect();
  };
}

function Figure({ host, widget, label, locale }: { host: HTMLElement; widget: unknown; label: string; locale: Locale }) {
  const [isNear, setIsNear] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setIsNear(true), { rootMargin: '100% 0px' });
    observer.observe(host);
    return () => observer.disconnect();
  }, [host]);
  useEffect(() => keepTextBelow(host), [host]);
  return createPortal(
    <Contained fallback={<Left host={host} />}>
      <div>
        <p className="qm-book-figure-by">{label}</p>
        {isNear ? (
          <Suspense>
            <Widget raw={widget} locale={locale} />
          </Suspense>
        ) : null}
      </div>
    </Contained>,
    host,
  );
}

/** Whether the reader holds a place (place.ts): only then `findPlace` gives the same object twice. What scrolls the page meanwhile is the reader. */
const isHeld = (text: HTMLElement) => {
  const place = findPlace(text);
  return place !== undefined && place === findPlace(text);
};

/** Our figures between the blocks of the text, each in an element of its own. No node of the text is moved or changed. */
export function Figures({ locale, book, section, text }: ExtrasProps) {
  const file = useBookFile(`${editionPath(book)}interactive.json`, isInteractive);
  // From the first render: the reader soon keeps another place, as no figure is there yet when it looks for this one.
  const start = useRef(placeOf(history.state));
  useEffect(() => {
    const listening = new AbortController();
    const moved = () => (start.current = undefined);
    for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown'] as const) window.addEventListener(type, moved, { passive: true, signal: listening.signal });
    // A screen reader or voice control scrolls without any of these.
    window.addEventListener('scroll', () => start.current && !isHeld(text) && moved(), { passive: true, signal: listening.signal });
    return () => listening.abort();
  }, [text]);
  const [placed, setPlaced] = useState<{ host: HTMLElement; widget: unknown; label: string }[]>([]);
  useLayoutEffect(() => {
    if (file.state !== 'ok') return;
    const found = file.data.figures.flatMap(({ after, widget }) => {
      const before = text.querySelector(`[id="${after}"]`);
      if (!before) return [];
      const host = Object.assign(document.createElement('div'), { id: `formla-${after}`, className: 'qm-book-figure', lang: locale });
      return [{ before, host, widget, label: LABEL[locale](section.figures.find((f) => f.id === after)?.number) }];
    });
    if (found.length === 0) return;
    const kept = start.current;
    // After a reload the kept block can stand below the one that is found first.
    const block = document.getElementById(kept?.id ?? '') ?? document.getElementById(findPlace(text)?.id ?? '');
    const top = block?.getBoundingClientRect().top ?? 0;
    for (const { before, host } of found) before.after(host);
    const inside = found.find(({ host }) => host.id === kept?.id)?.host;
    if (inside && kept) {
      // Else the place, which is kept as a part of the height, moves when the widget comes.
      inside.style.minHeight = `${kept.height}px`;
      holdPlace(kept);
    } else if (block && !isHeld(text)) {
      // Only once: a hold would undo what scrolls the page without a finger, a key or a wheel, such as a screen reader or the glide after a flick.
      const by = block.getBoundingClientRect().top - top;
      if (Math.abs(by) >= 1) window.scrollBy(0, by);
    }
    setPlaced(found);
    const bar = document.querySelector<HTMLElement>('.qm-reader-bar');
    const size = new ResizeObserver(() => {
      for (const { host } of found) host.style.setProperty('--qm-bar-height', `${bar?.offsetHeight}px`);
    });
    if (bar) size.observe(bar);
    return () => {
      size.disconnect();
      for (const { host } of found) host.remove();
    };
  }, [file, section, text, locale]);
  return placed.map(({ host, ...figure }) => <Figure key={host.id} host={host} locale={locale} {...figure} />);
}
