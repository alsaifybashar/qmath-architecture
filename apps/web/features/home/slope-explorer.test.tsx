// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Locale } from '../../i18n/config';
import { getMessages } from '../../i18n/messages';
import { SlopeExplorer, snap } from './slope-explorer';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (locale: Locale) => act(() => root.render(<SlopeExplorer m={getMessages(locale).home.slope} locale={locale} />));
const slider = () => host.querySelector('input') as HTMLInputElement;
const slide = (value: string) =>
  act(() => {
    // React ignores a value set through its own setter, so use the native one.
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(slider(), value);
    slider().dispatchEvent(new Event('input', { bubbles: true }));
  });

describe('SlopeExplorer', () => {
  it.each([
    ['1.5', 'At x = 1.5 the slope is 3.'],
    ['0', 'At x = 0 the slope is 0.'],
    ['-1.25', 'At x = −1.25 the slope is −2.5.'],
  ])('says the slope at %s, on the page and to a screen reader', (value, sentence) => {
    render('en');
    slide(value);
    expect(host.textContent).toContain(sentence);
    expect(slider().getAttribute('aria-valuetext')).toBe(sentence);
  });

  it('writes Swedish decimals', () => {
    render('sv');
    slide('-1.25');
    expect(host.textContent).toContain('x = −1,25');
    expect(host.textContent).toContain('−2,5');
  });

  it('shows the pattern only after the point has moved', () => {
    const { prompt, pattern } = getMessages('en').home.slope;
    render('en');
    expect(host.querySelector('[role=status]')?.textContent).toBe(prompt);
    slide('2');
    expect(host.querySelector('[role=status]')?.textContent).toBe(pattern);
  });

  it('keeps a dragged point on the steps and inside the range', () => {
    expect([snap(9), snap(-9), snap(1.3)]).toEqual([2, -2, 1.25]);
    expect(Object.is(snap(-0.1), 0)).toBe(true);
  });
});
