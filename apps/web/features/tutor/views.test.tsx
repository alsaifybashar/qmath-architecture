// @vitest-environment happy-dom
import { encodeFrame, happyPathFrames } from '@qmath/contracts/tutor-stream';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tutorMessages } from './messages';
import { TutorPanel } from './views';

const m = tutorMessages('en');
let root: Root;

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/quota')) return Response.json({ daily: { limit: 20, used: 3 }, monthly: { limit: 300, used: 3 } });
    if (url.endsWith('/conversations')) return Response.json({ conversationId: 'c' }, { status: 201 });
    return new Response(happyPathFrames.map(encodeFrame).join(''));
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<TutorPanel locale="en" context={{ contextType: 'lesson', contextId: 'L' }} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

it('has the conversation before the form, and the same log and field after an answer', async () => {
  const [talk, form] = document.querySelector('.qm-columns')?.children ?? [];
  const log = talk?.querySelector('[role=log]');
  const field = form?.querySelector('textarea');
  expect(talk?.textContent).toContain(m.empty);
  if (!log || !field) throw new Error('no log or no field');
  field.focus();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'What is a limit?');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => form?.querySelector<HTMLButtonElement>('button[type=submit]')?.click());
  await vi.waitFor(() => expect(talk?.querySelector('[role=status]')?.textContent).toBe(m.answered));
  expect(talk?.textContent).not.toContain(m.empty);
  expect(talk?.querySelector('[role=log]')).toBe(log);
  expect(log.children).toHaveLength(1);
  expect(log.textContent).toContain('What is a limit?');
  expect(document.activeElement).toBe(field);
});
