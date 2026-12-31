'use client';

import { memo, useDeferredValue, useEffect, useState } from 'react';
import { readingOf } from './answers';
import type { ExamMessages } from './messages';
import { Markdown } from './stem';
import { hintFor } from './typed-maths';

// A phone would turn "x" into "X" or "m" into "M", which is another answer.
// The blank placeholder lets a stylesheet tell an empty field (`:placeholder-shown`).
export const BLANK = ' ';
export const MATHS_FIELD = { type: 'text', autoComplete: 'off', autoCapitalize: 'none', autoCorrect: 'off', spellCheck: false, placeholder: BLANK } as const;

type ReadingMessages = Pick<ExamMessages, 'readFormula' | 'cannotRead'>;

/** The part of a text that cannot be read, and what to write instead. Undefined while it is half-typed. */
export function unreadablePart(text: string) {
  const reading = readingOf(text);
  if (reading === undefined || 'latex' in reading) return undefined;
  const hint = hintFor(text);
  return hint === 'halfTyped' ? undefined : { part: reading.unreadable, hint };
}

/** Drawn again only for another text: an exam renders at every key and every second. `box`: the name of the box it stands in. */
export const Reading = memo(function Reading({ text, box, readFormula, cannotRead }: { text: string; box?: string } & ReadingMessages) {
  const reading = readingOf(text);
  if (reading === undefined) return null;
  const from = box === undefined ? '' : `${box}: `;
  if ('latex' in reading) return <Markdown text={from + readFormula(reading.latex)} inline />;
  const unreadable = unreadablePart(text);
  return unreadable ? from + cannotRead(unreadable.part, unreadable.hint) : null;
});

/** What a screen reader hears: the value when the student pauses, not at every key. */
export function usePaused<T>(value: T): T {
  const [paused, setPaused] = useState(value);
  useEffect(() => {
    const pause = setTimeout(() => setPaused(value), 1000);
    return () => clearTimeout(pause);
  }, [value]);
  return paused;
}

/** How the grader reads a formula: drawn at once, and read aloud after a pause. */
export function TypedFormula({ text, label, readFormula, cannotRead }: { text: string; label: string } & ReadingMessages) {
  const shown = useDeferredValue(text);
  const spoken = usePaused(text);
  return (
    <>
      {/* Not hidden from a screen reader: a browser makes it a Tab stop when a long formula scrolls. */}
      <span className="qm-exam-read" role="group" aria-label={label}>
        <Reading text={shown} readFormula={readFormula} cannotRead={cannotRead} />
      </span>
      <span className="qm-exam-spoken" aria-live="polite">
        <Reading text={spoken} readFormula={readFormula} cannotRead={cannotRead} />
      </span>
    </>
  );
}
