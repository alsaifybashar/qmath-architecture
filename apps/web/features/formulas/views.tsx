'use client';

import type { LessonBody } from '@qmath/render';
import { useEffect, useState } from 'react';
import { useSaleMessages } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { courseHref, lessonHref, type Loaded } from '../lessons/bundles';
import { lessonMessages } from '../lessons/messages';
import { useBundle } from '../lessons/use-bundle';
import { Pending, useTitle } from '../lessons/views';
import { formulasPath, isFormulaSheet, type FormulaSheet } from './formulas';
import { formulaMessages } from './messages';

type Body = typeof LessonBody;
/** Not `next/dynamic`, which does not tell when it has loaded: before that, the page would print without formulas. */
export const loadBody = (): Promise<Loaded<Body>> =>
  import('@qmath/render').then(
    (m) => ({ state: 'ok', data: m.LessonBody }),
    () => ({ state: 'error' }),
  );

/** One static file and no module API, so the sheet opens and prints with every backend down (CLAUDE.md §2.10). */
export function FormulaSheetView({ locale, courseId }: { locale: Locale; courseId: string }) {
  const sheet = useBundle(formulasPath(locale, courseId), isFormulaSheet);
  const [body, setBody] = useState<Loaded<Body>>({ state: 'loading' });
  useEffect(() => void loadBody().then(setBody), []);
  return <FormulaSheetPage locale={locale} courseId={courseId} sheet={sheet} body={body} />;
}

export function FormulaSheetPage({ locale, courseId, sheet, body }: { locale: Locale; courseId: string; sheet: Loaded<FormulaSheet>; body: Loaded<Body> }) {
  const m = useSaleMessages(formulaMessages(locale));
  const lesson = lessonMessages(locale);
  const heading = sheet.state === 'ok' ? m.courseHeading(sheet.data.title) : undefined;
  useTitle(heading);
  return (
    <>
      <p className="qm-back">
        <a href={courseHref(locale, courseId)}>{lesson.backToCourse}</a>
      </p>
      <article className="qm-panel qm-formulas">
        <h1>{heading ?? m.heading}</h1>
        {sheet.state !== 'ok' ? (
          <Pending loaded={sheet} missing={m.empty} m={lesson} />
        ) : body.state !== 'ok' ? (
          <Pending loaded={body} missing={m.empty} m={lesson} />
        ) : (
          <>
            {sheet.data.lessons.length > 0 ? (
              <button type="button" onClick={() => void document.fonts.ready.then(() => window.print())}>
                {m.print}
              </button>
            ) : sheet.data.premiumFormulas ? null : (
              <p>{m.empty}</p>
            )}
            {sheet.data.lessons.map((l) => (
              <section key={l.lessonId} aria-labelledby={`lesson-${l.lessonId}`}>
                <h2 id={`lesson-${l.lessonId}`}>
                  <a href={lessonHref(locale, courseId, l.lessonId)}>{l.title}</a>
                </h2>
                <body.data markdown={l.markdown} locale={locale} />
              </section>
            ))}
            {sheet.data.premiumFormulas ? <p>{m.premiumRequired}</p> : null}
          </>
        )}
      </article>
    </>
  );
}
