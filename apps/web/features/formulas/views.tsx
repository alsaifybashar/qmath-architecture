'use client';

import dynamic from 'next/dynamic';
import { useSaleMessages } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { courseHref, lessonHref } from '../lessons/bundles';
import { lessonMessages } from '../lessons/messages';
import { useBundle } from '../lessons/use-bundle';
import { Pending, useTitle } from '../lessons/views';
import { formulasPath, isFormulaSheet } from './formulas';
import { formulaMessages } from './messages';

const LessonBody = dynamic(() => import('@qmath/render').then((m) => m.LessonBody), { ssr: false });

/** One static file and no module API, so the sheet opens and prints with every backend down (CLAUDE.md §2.10). */
export function FormulaSheetView({ locale, courseId }: { locale: Locale; courseId: string }) {
  const m = useSaleMessages(formulaMessages(locale));
  const lesson = lessonMessages(locale);
  const sheet = useBundle(formulasPath(locale, courseId), isFormulaSheet);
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
        ) : (
          <>
            {sheet.data.lessons.length > 0 ? (
              <button type="button" onClick={() => window.print()}>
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
                <LessonBody markdown={l.markdown} locale={locale} />
              </section>
            ))}
            {sheet.data.premiumFormulas ? <p>{m.premiumRequired}</p> : null}
          </>
        )}
      </article>
    </>
  );
}
