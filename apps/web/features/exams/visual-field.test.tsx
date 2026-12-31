// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';

/** MathLive needs a real browser: tests/e2e/journeys/question-types.spec.ts has that. Here it only keeps its value. */
vi.mock('mathlive', () => {
  class MathfieldElement extends HTMLElement {
    value = '';
    keybindings = [];
    setValue = (latex: string) => void (this.value = latex);
    resetUndo() {}
  }
  customElements.define('math-field', MathfieldElement);
  Object.assign(window, { mathVirtualKeyboard: Object.assign(new EventTarget(), { layouts: [], hide() {} }) });
  return { MathfieldElement };
});

it('shows a draft again after it refused the one that replaced it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const { VisualField } = await import('./visual-field');
  const onRefuse = vi.fn();
  const mount = async (...texts: string[]) => {
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    for (const text of texts) await act(async () => root.render(<VisualField id="A" label="" description="" text={text} onText={() => {}} invalid={false} onRefuse={onRefuse} onPasteRefused={() => {}} onFocus={() => {}} />));
    await act(async () => root.unmount());
  };
  await mount('x^2', 'log(8, 2)');
  expect(onRefuse).toHaveBeenCalledTimes(1);
  await mount('x^2');
  expect(onRefuse).toHaveBeenCalledTimes(1);
  vi.unstubAllGlobals();
});
