import { useLayoutEffect, useRef, type ReactNode } from 'react';
import type { Locale } from '../../../i18n/config';
import type { Colour, Mark } from './api';
import { markMessages } from './messages';
import { FORMULA } from './passage';

/** The word, with a sample of the line that the mark has in the text. */
export function Kind({ colour, locale }: { colour: Colour; locale: Locale }) {
  return (
    <span className="qm-mark-kind">
      <span className={`qm-mark-sample qm-mark-${colour}`} aria-hidden="true" />
      {markMessages(locale).colours[colour]}
    </span>
  );
}

/** The marked words. `nodes` has the formulas drawn; without it they can only be named. */
function Quote({ quote, nodes, lang, locale }: { quote: string; nodes: (string | Element)[] | undefined; lang: string | undefined; locale: Locale }) {
  const drawn = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    drawn.current?.replaceChildren(...(nodes ?? []).map((n) => (typeof n === 'string' ? n : (n.querySelector('.katex') ?? n).cloneNode(true))));
  }, [nodes]);
  return <q lang={lang}>{nodes ? <span ref={drawn} /> : quote.replaceAll(FORMULA, markMessages(locale).formula)}</q>;
}

/** What a mark says in a list: only phrasing content, as it stands in a button or a link. */
export function MarkText({ mark, text, nodes, changed, state, lang, locale }: { mark: Mark; text: string; nodes: (string | Element)[] | undefined; changed: boolean; state: string | false | undefined; lang: string | undefined; locale: Locale }): ReactNode {
  const m = markMessages(locale);
  return (
    <>
      <Kind colour={mark.colour ?? 'important'} locale={locale} />
      <Quote quote={mark.quote ?? ''} nodes={nodes} lang={lang} locale={locale} />
      {text === '' ? null : <span className="qm-mark-comment">{text}</span>}
      {changed ? <small>{m.textChanged}</small> : null}
      {state ? <small>{state}</small> : null}
    </>
  );
}
