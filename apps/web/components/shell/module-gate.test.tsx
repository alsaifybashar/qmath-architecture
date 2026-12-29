// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseClientConfig } from './client-config';
import { shellMessages } from './messages';
import { ModuleGate } from './module-gate';
import { ModuleStatusContext } from './module-status';

let root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('shows one notice when two modules of a page are down with the same words, also after one of them is back', async () => {
  const messages = shellMessages('en');
  const show = (modules: Record<string, { maintenance: boolean }>) =>
    act(async () =>
      root.render(
        <ModuleStatusContext value={{ statuses: parseClientConfig({ modules }), settled: true }}>
          <ModuleGate module="gamification" locale="en" messages={messages}>days</ModuleGate>
          <ModuleGate module="adaptive" locale="en" messages={messages}>strength</ModuleGate>
        </ModuleStatusContext>,
      ),
    );
  const hidden = () => [...document.querySelectorAll<HTMLElement>('.qm-pip-card')].map((card) => card.hidden);
  const down = { maintenance: true };
  await show({ gamification: down, adaptive: down });
  expect(hidden()).toEqual([false, true]);
  await show({ adaptive: down });
  expect(hidden()).toEqual([false]);
});
