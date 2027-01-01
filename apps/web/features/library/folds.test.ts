// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { followPlace } from './place';

const section = () => {
  const text = document.createElement('div');
  text.innerHTML = '<p id="a" data-block>A</p><details><summary>More</summary><p id="b" data-block>B</p></details><details><summary>Hint</summary><p id="c" data-block>C</p></details>';
  document.body.replaceChildren(text);
  return text;
};
const folds = (text: HTMLElement) => [...text.querySelectorAll('details')];

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  history.replaceState(null, '', '/');
});

it('opens the folds again that were open when the page was loaded again, without a scroll in between', async () => {
  const text = section();
  const stop = followPlace(text, () => undefined);
  const fold = folds(text)[1] as HTMLDetailsElement;
  fold.open = true;
  fold.dispatchEvent(new Event('toggle'));
  await vi.advanceTimersByTimeAsync(1_000);
  stop();
  const again = section();
  followPlace(again, () => undefined)();
  expect(folds(again).map((d) => d.open)).toEqual([false, true]);
});

it('stays far below the 100 changes of the history in 30 seconds that Safari allows', async () => {
  const text = section();
  const stop = followPlace(text, () => undefined);
  const write = vi.spyOn(history, 'replaceState');
  const fold = folds(text)[0] as HTMLDetailsElement;
  for (let i = 0; i < 300; i++) {
    fold.open = !fold.open;
    fold.dispatchEvent(new Event('toggle'));
    // Long enough for each to be kept, if nothing held them back.
    await vi.advanceTimersByTimeAsync(i % 2 === 0 ? 50 : 450);
  }
  stop();
  expect(write.mock.calls.length).toBeGreaterThan(0);
  // 75 seconds.
  expect(write.mock.calls.length).toBeLessThanOrEqual(76);
});
