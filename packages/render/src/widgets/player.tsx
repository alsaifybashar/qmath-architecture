'use client';

import { useEffect, useRef, useState } from 'react';
import { renderMessages, type RenderLocale } from '../messages.js';
import { longest } from './describe.js';
import { Track } from './plot.js';
import { REST_MS, STEP_MS } from './story.js';

type Sentence = Record<RenderLocale, string>;
/** The stops of the line between two steps. */
const STOPS = 20;

/** The place in a story of `count` steps. It moves only when the student plays it, and stands still once they change the figure themselves. `onTell` ends what else moves the figure. */
export function useStory(count: number, onTell?: () => void) {
  const last = Math.max(0, count - 1);
  const [at, setAt] = useState(0);
  const [isTold, setTold] = useState(count > 0);
  const [isRunning, setRunning] = useState(false);
  const [before, setBefore] = useState('');
  const request = useRef(0);
  useEffect(() => () => cancelAnimationFrame(request.current), []);
  const stop = () => {
    cancelAnimationFrame(request.current);
    setRunning(false);
  };
  const seek = (to: number) => {
    stop();
    onTell?.();
    setTold(true);
    setAt(Math.min(last, Math.max(0, to)));
  };
  /** Runs to the step `to`, with a rest at each one on the way, and `wait` before the first. Under reduced motion it goes one step on at once. */
  const run = (from: number, to: number, said: string, wait = 0) => {
    seek(from);
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return wait > 0 ? undefined : setAt(Math.min(to, Math.floor(from + 1e-9) + 1));
    setBefore(said);
    setRunning(true);
    let [place, rest] = [from, wait];
    let then: number | undefined;
    const tick = (now: number) => {
      const passed = now - (then ?? now);
      then = now;
      if (rest > 0) rest -= passed;
      else {
        const next = Math.min(to, Math.floor(place + 1e-9) + 1);
        place += passed / STEP_MS;
        if (place >= next) [place, rest] = [next, REST_MS];
        setAt(place);
      }
      if (place >= to) setRunning(false);
      else request.current = requestAnimationFrame(tick);
    };
    request.current = requestAnimationFrame(tick);
  };
  return {
    at,
    last,
    isTold,
    isRunning,
    stop,
    seek,
    play: (said: string) => (at >= last ? run(0, last, said, REST_MS) : run(at, last, said)),
    next: (said: string) => (isTold ? run(at, Math.min(last, Math.floor(at + 1e-9) + 1), said) : seek(at)),
    back: () => seek(isTold ? Math.ceil(at - 1e-9) - 1 : at),
    /** The student has changed the figure: from now on it is theirs, until they play or step. */
    leave: () => (stop(), setTold(false)),
    /** What a screen reader hears: while the picture moves, the last text, so that the next one is a change that it reads. */
    heard: (said: string) => (isRunning ? before : said),
  };
}

const ICONS = {
  play: <path d="M8 5l11 7-11 7z" fill="currentColor" />,
  pause: <path d="M8 5v14M16 5v14" strokeWidth={3.5} />,
  back: <path d="M15 5l-7 7 7 7" />,
  next: <path d="M9 5l7 7-7 7" />,
};

/** The sentence of the step, and under it the ways through the story. */
export function Player({ story, says, said, locale }: { story: ReturnType<typeof useStory>; says: readonly Sentence[]; said: string; locale: RenderLocale }) {
  const m = renderMessages(locale);
  const { at, last, isTold, isRunning } = story;
  const step = Math.ceil(at - 1e-9);
  const part = Math.round(100 * (at - step + 1));
  const button = (icon: keyof typeof ICONS, label: string, onClick: () => void, isOff = false) => (
    <button type="button" aria-label={label} aria-disabled={isOff} className={icon === 'play' || icon === 'pause' ? 'qm-button' : undefined} onClick={() => isOff || onClick()}>
      <svg aria-hidden="true" viewBox="0 0 24 24">
        {ICONS[icon]}
      </svg>
    </button>
  );
  return (
    <div className="qm-widget-story">
      <p aria-live="polite" data-room={longest([...says.map((say) => say[locale]), m.storyLeft])}>
        <span>{isTold ? says[step]?.[locale] : m.storyLeft}</span>
      </p>
      <div role="group" aria-label={m.story}>
        {isRunning ? button('pause', m.pause, story.stop) : button('play', m.play, () => story.play(said))}
        {button('back', m.previousStep, story.back, isTold && at <= 0)}
        {button('next', m.nextStep, () => story.next(said), isTold && at >= last)}
        <Track min={0} max={last * STOPS} step={1} value={at * STOPS} aria-label={m.storyPlace} aria-valuetext={`${m.stepOf(step + 1, last + 1)}${part < 100 ? `, ${m.percent(part)}` : ''}`} onChange={(e) => story.seek(Number(e.target.value) / STOPS)} />
        <span aria-hidden="true">{m.stepShort(step + 1, last + 1)}</span>
      </div>
    </div>
  );
}
