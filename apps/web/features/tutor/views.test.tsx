// @vitest-environment happy-dom
import { encodeFrame, happyPathFrames, type StreamFrame } from '@qmath/contracts/tutor-stream';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { tutorMessages } from './messages';
import { TutorPanel } from './views';

const m = tutorMessages('en');
const encoder = new TextEncoder();
const scrollTo = vi.fn();
let root: Root;
let stream: ReadableStreamDefaultController<Uint8Array>;

const get = (selector: string) => {
  const found = document.querySelector<HTMLElement>(selector);
  if (!found) throw new Error(`no ${selector}`);
  return found;
};
const status = () => get('.qm-tutor-form [role=status]').textContent;
/** One piece of the answer arrives. */
const send = (frame: StreamFrame) =>
  act(async () => {
    stream.enqueue(encoder.encode(encodeFrame(frame)));
    await new Promise((r) => setTimeout(r, 0));
  });
const delta = (text: string) => send({ event: 'delta', data: { text } });
const frame = (event: StreamFrame['event']) => {
  const found = happyPathFrames.find((f) => f.event === event);
  if (!found) throw new Error(`no frame ${event}`);
  return found;
};
const finish = async () => {
  await send(frame('done'));
  await act(async () => {
    stream.close();
    await new Promise((r) => setTimeout(r, 0));
  });
};
const askFor = async (question: string) => {
  const field = get('textarea');
  field.focus();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, question);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => {
    get('button[type=submit]').click();
    await new Promise((r) => setTimeout(r, 0));
  });
  await send(frame('meta'));
};

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('scrollY', 0);
  scrollTo.mockReset();
  vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(function (this: Element) {
    scrollTo(this.querySelector('.qm-tutor-question')?.textContent);
  });
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/quota')) return Response.json({ daily: { limit: 20, used: 3 }, monthly: { limit: 300, used: 3 } });
    if (url.endsWith('/conversations')) return Response.json({ conversationId: 'c' }, { status: 201 });
    return new Response(new ReadableStream<Uint8Array>({ start: (controller) => void (stream = controller) }));
  });
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () => root.render(<TutorPanel locale="en" context={{ contextType: 'lesson', contextId: 'L' }} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('has the conversation before the form, and an answer grows in the same log while the focus stays in the field', async () => {
  const [talk, form] = get('.qm-columns').children;
  const log = get('[role=log]');
  expect(talk?.contains(log)).toBe(true);
  expect(form?.contains(get('form'))).toBe(true);
  expect(talk?.textContent).toContain(m.empty);
  expect([log.getAttribute('aria-live'), log.getAttribute('aria-busy'), status()]).toEqual(['polite', 'false', '']);

  await askFor('What is a limit?');
  expect(talk?.textContent).not.toContain(m.empty);
  await delta('It comes ');
  expect(get('.qm-tutor-answer').textContent?.trim()).toBe('It comes');
  expect([log.getAttribute('aria-busy'), status()]).toEqual(['true', m.answering]);
  await delta('close to a.');
  expect(get('.qm-tutor-answer').textContent?.trim()).toBe('It comes close to a.');
  await finish();

  expect([log.getAttribute('aria-busy'), status()]).toEqual(['false', m.answered]);
  expect(get('[role=log]')).toBe(log);
  expect(log.children).toHaveLength(1);
  expect(log.textContent).toContain('What is a limit?');
  expect(document.activeElement).toBe(get('textarea'));
});

it('keeps a new question in view while its answer grows, until the student scrolls', async () => {
  const first = `${m.you}: First`;
  await askFor('First');
  await delta('One');
  const before = scrollTo.mock.calls.length;
  expect(before).toBeGreaterThan(1);
  expect(new Set(scrollTo.mock.calls.flat())).toEqual(new Set([first]));

  vi.stubGlobal('scrollY', 300);
  await delta(' two');
  await finish();
  expect(scrollTo).toHaveBeenCalledTimes(before);

  await askFor('Second');
  expect(scrollTo).toHaveBeenLastCalledWith(`${m.you}: Second`);
});
