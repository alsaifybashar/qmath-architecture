import { useEffect, useRef, useState } from 'react';

const RUN_MS = 5000;

/**
 * Movement that the student starts and can stop: `frame` gets the part done, from 0 to 1, for 5 seconds. Under reduced
 * motion `step` runs once instead.
 */
export function useRun() {
  const [isRunning, setRunning] = useState(false);
  const request = useRef(0);
  useEffect(() => () => cancelAnimationFrame(request.current), []);
  const stop = () => {
    cancelAnimationFrame(request.current);
    setRunning(false);
  };
  const start = (frame: (done: number) => void, step: () => void) => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return step();
    let from: number | undefined;
    const tick = (now: number) => {
      from ??= now;
      const done = Math.min(1, (now - from) / RUN_MS);
      frame(done);
      if (done < 1) request.current = requestAnimationFrame(tick);
      else setRunning(false);
    };
    setRunning(true);
    request.current = requestAnimationFrame(tick);
  };
  return { isRunning, start, stop };
}
