import type { FormulaBlock, formulaBlocks, LessonBody, renderInline } from '@qmath/render';
import { useEffect, useId, useRef, useState } from 'react';
import { Pip } from '../../components/mascot/pip';
import type { Locale } from '../../i18n/config';
import { formulaMessages } from './messages';

/** What the page needs of `@qmath/render`, which loads after it. */
export interface Renderer {
  LessonBody: typeof LessonBody;
  formulaBlocks: typeof formulaBlocks;
  renderInline: typeof renderInline;
}

export interface Card extends FormulaBlock {
  /** The title of the lesson, and its page. */
  lesson: string;
  href: string;
}

interface Round {
  cards: readonly Card[];
  /** Still to be known, the present card first. */
  queue: readonly Card[];
  /** Not known the first time. */
  missed: ReadonlySet<Card>;
  shown: boolean;
}

const newRound = (cards: readonly Card[]): Round => ({
  cards,
  queue: cards.map((card) => ({ card, at: Math.random() })).sort((a, b) => a.at - b.at).map(({ card }) => card),
  missed: new Set(),
  shown: false,
});

/** The formulas one by one, from memory. The student is the judge, and a reload forgets everything. */
export function FormulaTest({ locale, cards, renderer, onBack }: { locale: Locale; cards: readonly Card[]; renderer: Renderer; onBack: () => void }) {
  const m = formulaMessages(locale);
  const [round, setRound] = useState(() => newRound(cards));
  const id = useId();
  // The button that was pressed goes away at each step: the focus goes to the new card, its formula or the end.
  const target = useRef<HTMLDivElement & HTMLHeadingElement>(null);
  useEffect(() => target.current?.focus(), [round]);

  const { LessonBody, renderInline } = renderer;
  const { queue, missed, shown } = round;
  const card = queue[0];
  const title = (c: Card) => ({ __html: renderInline(c.title) });

  function answer(current: Card, knew: boolean) {
    const rest = queue.slice(1);
    setRound({ ...round, queue: knew ? rest : [...rest, current], missed: knew ? missed : new Set(missed).add(current), shown: false });
  }

  const again = round.cards.filter((c) => missed.has(c));
  const some = again.length > 0 && again.length < cards.length;
  return (
    <>
      <p className="qm-formula-print">{m.printFromSheet}</p>
      <div className="qm-formula-test">
        <button type="button" onClick={onBack}>
          {m.backToSheet}
        </button>
        {card ? (
          <>
            <progress aria-hidden="true" value={round.cards.length - queue.length} max={round.cards.length} />
            <p id={`${id}-left`}>{m.left(queue.length)}</p>
            <h2 ref={shown ? undefined : target} tabIndex={-1} aria-describedby={`${id}-lesson ${id}-left`} dangerouslySetInnerHTML={title(card)} />
            <p id={`${id}-lesson`}>{m.fromLesson(card.lesson)}</p>
            <p>{m.task}</p>
            {/* The focus says only the label, and the live region the formula. */}
            <div aria-live="polite">
              {shown ? (
                <div ref={target} tabIndex={-1} role="group" aria-label={m.formula}>
                  <LessonBody markdown={card.markdown} locale={locale} />
                </div>
              ) : null}
            </div>
            {shown ? (
              <div className="qm-actions">
                <button type="button" className="qm-button" onClick={() => answer(card, true)}>
                  {m.knew}
                </button>
                <button type="button" onClick={() => answer(card, false)}>
                  {m.notYet}
                </button>
              </div>
            ) : (
              <button type="button" className="qm-button" onClick={() => setRound({ ...round, shown: true })}>
                {m.show}
              </button>
            )}
            <p>{m.selfJudged}</p>
          </>
        ) : (
          <>
            <Pip pose="cheer" size={96} />
            <h2 ref={target} tabIndex={-1}>
              {m.doneHeading}
            </h2>
            <p>{m.knewFirst(round.cards.length - again.length, round.cards.length)}</p>
            {again.length > 0 ? (
              <>
                <p>{m.encouragement}</p>
                <h3 id={`${id}-again`}>{m.readAgain}</h3>
                <ul className="qm-formula-again" aria-labelledby={`${id}-again`}>
                  {again.map((c, i) => (
                    <li key={i}>
                      <span dangerouslySetInnerHTML={title(c)} />
                      <a href={c.href}>{c.lesson}</a>
                    </li>
                  ))}
                </ul>
              </>
            ) : null}
            <div className="qm-actions">
              {some ? (
                <button type="button" className="qm-button" onClick={() => setRound(newRound(again))}>
                  {m.testMissed}
                </button>
              ) : null}
              <button type="button" className={some ? undefined : 'qm-button'} onClick={() => setRound(newRound(cards))}>
                {m.testAll}
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
