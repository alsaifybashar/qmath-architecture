'use client';

import { Suspense, lazy, useEffect, useLayoutEffect, useState } from 'react';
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

function Figure({ host, widget, label, locale }: { host: HTMLElement; widget: unknown; label: string; locale: Locale }) {
  const [isNear, setIsNear] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setIsNear(true), { rootMargin: '100% 0px' });
    observer.observe(host);
    // Safari has no scroll anchoring: what grows above the screen would push the text down.
    if (CSS.supports('overflow-anchor', 'auto')) return () => observer.disconnect();
    let { height } = host.getBoundingClientRect();
    const size = new ResizeObserver(() => {
      const now = host.getBoundingClientRect();
      if (now.top + height <= 0) window.scrollBy(0, now.height - height);
      height = now.height;
    });
    size.observe(host);
    return () => {
      observer.disconnect();
      size.disconnect();
    };
  }, [host]);
  return createPortal(
    <Contained fallback={<Left host={host} />}>
      <div>
        {isNear ? (
          <Suspense>
            <Widget raw={widget} locale={locale} />
          </Suspense>
        ) : null}
        <p className="qm-book-figure-by">{label}</p>
      </div>
    </Contained>,
    host,
  );
}

/** Our figures between the blocks of the text, each in an element of its own. No node of the text is moved or changed. */
export function Figures({ locale, book, section, text }: ExtrasProps) {
  const file = useBookFile(`${editionPath(book)}interactive.json`, isInteractive);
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
    // After Back or a reload the place can be in a figure, which was not there yet when the reader looked for it.
    const kept = placeOf(history.state);
    const place = found.some(({ host }) => host.id === kept?.id) ? kept : findPlace(text);
    for (const { before, host } of found) before.after(host);
    if (place) holdPlace(place);
    setPlaced(found);
    return () => {
      for (const { host } of found) host.remove();
    };
  }, [file, section, text, locale]);
  return placed.map(({ host, ...figure }) => <Figure key={host.id} host={host} locale={locale} {...figure} />);
}
