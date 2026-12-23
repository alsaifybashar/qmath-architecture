'use client';

import { useEffect, useRef, useState } from 'react';
import { SignInPrompt } from '../../components/shell/sign-in-prompt';
import type { Locale } from '../../i18n/config';
import { TickIcon } from './icons';
import { lessonMessages, type LessonMessages } from './messages';
import { markDone, type Counts, type SaveState } from './progress';

function saveMessage(state: SaveState, counts: Counts, locale: Locale, m: LessonMessages): string | null {
  if (state === 'saved') return m.saved(counts.done, counts.total);
  if (typeof state === 'string' || state.status === 401) return null;
  const why = state.code === 'MAINTENANCE' ? (state.message?.[locale] ?? m.saveMaintenance) : state.queued ? m.saveLater : m.saveFailed;
  return state.queued ? `${why} ${m.saveKept}` : why;
}

export function LessonDoneView({ done, state, counts, locale, onMark }: { done: boolean; state: SaveState; counts: Counts; locale: Locale; onMark: () => void }) {
  const m = lessonMessages(locale);
  // aria-disabled, not disabled: the button keeps the keyboard focus while it saves and once it is done.
  const inert = done || state === 'saving';
  return (
    <div className="qm-lesson-done">
      <button type="button" className={done ? 'qm-is-done' : 'qm-button'} aria-disabled={inert} onClick={inert ? undefined : onMark}>
        {done ? <TickIcon /> : null}
        {done ? m.lessonDone : state === 'saving' ? m.saving : m.markDone}
      </button>
      <p role="status">{saveMessage(state, counts, locale, m)}</p>
      {typeof state === 'object' && state.status === 401 ? <SignInPrompt locale={locale} message={m.saveSignedOut} /> : null}
    </div>
  );
}

/** Seconds this page has been visible: `lesson.completed` carries them once, and study habits count them. */
function useVisibleSeconds() {
  const seconds = useRef(0);
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') seconds.current += 1;
    }, 1000);
    return () => clearInterval(timer);
  }, []);
  return seconds;
}

export function LessonDone({ locale, lessonId, done, counts, onDone }: { locale: Locale; lessonId: string; done: boolean; counts: Counts; onDone: () => void }) {
  const [state, setState] = useState<SaveState>('idle');
  const seconds = useVisibleSeconds();
  return <LessonDoneView done={done} state={state} counts={counts} locale={locale} onMark={() => void markDone(lessonId, seconds.current, setState, onDone)} />;
}
