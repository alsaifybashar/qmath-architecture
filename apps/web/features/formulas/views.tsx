'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';
import { Pip } from '../../components/mascot/pip';
import { useSaleMessages } from '../../components/shell/module-status';
import '../../components/shell/pip-card.css';
import type { Locale } from '../../i18n/config';
import { courseHref, lessonHref, type Loaded } from '../lessons/bundles';
import { lessonMessages } from '../lessons/messages';
import { useBundle } from '../lessons/use-bundle';
import { Pending, useTitle } from '../lessons/views';
import { formulasPath, isFormulaSheet, type FormulaSheet } from './formulas';
import { formulaMessages } from './messages';
import { FormulaTest, type Renderer } from './self-test';

/** Not `next/dynamic`, which does not tell when it has loaded: before that, the page would print without formulas. */
export const loadRenderer = (): Promise<Loaded<Renderer>> =>
  import('@qmath/render').then(
    ({ LessonBody, formulaBlocks, renderInline }) => ({ state: 'ok', data: { LessonBody, formulaBlocks, renderInline } }),
    () => ({ state: 'error' }),
  );

/** One static file and no module API, so the sheet opens and prints with every backend down (CLAUDE.md §2.10). */
export function FormulaSheetView({ locale, courseId }: { locale: Locale; courseId: string }) {
  const sheet = useBundle(formulasPath(locale, courseId), isFormulaSheet);
  const [renderer, setRenderer] = useState<Loaded<Renderer>>({ state: 'loading' });
  useEffect(() => void loadRenderer().then(setRenderer), []);
  return <FormulaSheetPage locale={locale} courseId={courseId} sheet={sheet} renderer={renderer} />;
}

/** The second click of a double click, or a held Enter, would press the button that took the place of the first one. */
function ignoreRepeat(event: KeyboardEvent | MouseEvent) {
  if (!('repeat' in event ? event.repeat && event.key === 'Enter' : event.detail > 1)) return;
  event.preventDefault();
  event.stopPropagation();
}

export function FormulaSheetPage({ locale, courseId, sheet, renderer }: { locale: Locale; courseId: string; sheet: Loaded<FormulaSheet>; renderer: Loaded<Renderer> }) {
  const m = formulaMessages(locale);
  const lesson = lessonMessages(locale);
  const heading = sheet.state === 'ok' ? m.courseHeading(sheet.data.title) : undefined;
  useTitle(heading);
  return (
    <>
      <p className="qm-back">
        <a href={courseHref(locale, courseId)}>{lesson.backToCourse}</a>
      </p>
      <article className="qm-formulas" onClickCapture={ignoreRepeat} onKeyDownCapture={ignoreRepeat}>
        <h1>{heading ?? m.heading}</h1>
        {sheet.state === 'error' && sheet.missing ? (
          <NoSheet locale={locale} courseId={courseId} />
        ) : sheet.state !== 'ok' ? (
          <Pending loaded={sheet} missing={m.empty} m={lesson} />
        ) : renderer.state !== 'ok' ? (
          <Pending loaded={renderer} missing={m.empty} m={lesson} />
        ) : (
          <Sheet locale={locale} courseId={courseId} sheet={sheet.data} renderer={renderer.data} />
        )}
      </article>
    </>
  );
}

function NoSheet({ locale, courseId }: { locale: Locale; courseId: string }) {
  return (
    <div role="status" className="qm-card qm-pip-card">
      <Pip size={96} />
      <p>{formulaMessages(locale).empty}</p>
      <a className="qm-button" href={courseHref(locale, courseId)}>
        {lessonMessages(locale).backToCourse}
      </a>
    </div>
  );
}

function Sheet({ locale, courseId, sheet, renderer }: { locale: Locale; courseId: string; sheet: FormulaSheet; renderer: Renderer }) {
  const m = useSaleMessages(formulaMessages(locale));
  const [testing, setTesting] = useState(false);
  const testButton = useRef<HTMLButtonElement>(null);
  const { LessonBody, formulaBlocks } = renderer;
  const cards = useMemo(
    () => sheet.lessons.flatMap((l) => formulaBlocks(l.markdown).filter((b) => b.hasBody).map((block) => ({ ...block, lesson: l.title, href: lessonHref(locale, courseId, l.lessonId) }))),
    [sheet, formulaBlocks, locale, courseId],
  );

  function backToSheet() {
    flushSync(() => setTesting(false));
    testButton.current?.focus();
  }

  if (testing) return <FormulaTest locale={locale} cards={cards} renderer={renderer} onBack={backToSheet} />;
  return (
    <>
      {sheet.lessons.length > 0 ? (
        <div className="qm-actions">
          <button type="button" onClick={() => void document.fonts.ready.then(() => window.print())}>
            {m.print}
          </button>
          {cards.length > 0 ? (
            <button type="button" className="qm-button" ref={testButton} onClick={() => setTesting(true)}>
              {m.test}
            </button>
          ) : null}
        </div>
      ) : sheet.premiumFormulas ? null : (
        <NoSheet locale={locale} courseId={courseId} />
      )}
      {sheet.lessons.map((l) => (
        <section key={l.lessonId} aria-labelledby={`lesson-${l.lessonId}`}>
          <h2 id={`lesson-${l.lessonId}`}>
            <a href={lessonHref(locale, courseId, l.lessonId)}>{l.title}</a>
          </h2>
          <LessonBody markdown={l.markdown} locale={locale} />
        </section>
      ))}
      {sheet.premiumFormulas ? <p>{m.premiumRequired}</p> : null}
    </>
  );
}
