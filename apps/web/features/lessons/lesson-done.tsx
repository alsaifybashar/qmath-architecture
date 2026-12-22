'use client';

import { useState } from 'react';
import type { Locale } from '../../i18n/config';
import { TickIcon } from './icons';
import { lessonMessages, type LessonMessages } from './messages';
import { markDone, type Counts, type SaveState } from './progress';

export function LessonDoneView({ done, state, counts, m, onMark }: { done: boolean; state: SaveState; counts: Counts; m: LessonMessages; onMark: () => void }) {
  // aria-disabled, not disabled: the button keeps the keyboard focus while it saves and once it is done.
  const inert = done || state === 'saving';
  return (
    <div className="qm-lesson-done">
      <button type="button" className={done ? 'qm-is-done' : 'qm-button'} aria-disabled={inert} onClick={inert ? undefined : onMark}>
        {done ? <TickIcon /> : null}
        {done ? m.lessonDone : state === 'saving' ? m.saving : m.markDone}
      </button>
      <p role="status">
        {state === 'saved' ? m.saved(counts.done, counts.total) : state === 'failed' ? m.saveFailed : state === 'signedOut' ? m.saveSignedOut : null}
      </p>
    </div>
  );
}

export function LessonDone({ locale, lessonId, done, counts, onDone }: { locale: Locale; lessonId: string; done: boolean; counts: Counts; onDone: () => void }) {
  const [state, setState] = useState<SaveState>('idle');
  return <LessonDoneView done={done} state={state} counts={counts} m={lessonMessages(locale)} onMark={() => void markDone(lessonId, setState, onDone)} />;
}
