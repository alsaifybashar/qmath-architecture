// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { consentMessages } from './messages';

vi.mock('next/navigation', () => ({ usePathname: () => '/en' }));
vi.mock('./consent', async (importOriginal) => ({ ...(await importOriginal<object>()), loadServerConsent: async () => 'none', syncConsent: async () => true }));
const { ConsentBanner } = await import('./banner');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = consentMessages('en');
let host: HTMLElement;
let root: Root;
beforeEach(async () => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<ConsentBanner locale="en" />));
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const focused = () => document.activeElement?.textContent;
const press = (name: string) =>
  act(async () => {
    const button = [...host.querySelectorAll('button')].find((b) => b.textContent === name);
    button?.focus();
    button?.click();
  });

it('takes no focus when it opens by itself, then moves it on with every step', async () => {
  expect(document.activeElement).toBe(document.body);
  await press(m.choose);
  expect(focused()).toBe(m.heading);
  await press(m.save);
  expect(focused()).toBe(m.settings);
  expect(document.activeElement?.tagName).toBe('P');
  await press(m.settings);
  expect(focused()).toBe(m.heading);
});
