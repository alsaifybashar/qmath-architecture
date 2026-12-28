// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ActionState } from './actions';
import { accountMessages } from './messages';

vi.mock('./actions', () => ({ enrolTotp: vi.fn(), verifyTotp: vi.fn() }));
const { ActionForm } = await import('./forms');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLElement;
let root: Root;
let finish: (state: ActionState) => void;
const action = vi.fn((_: ActionState, _data: FormData) => new Promise<ActionState>((resolve) => (finish = resolve)));

beforeEach(() => {
  action.mockClear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() =>
    root.render(
      <ActionForm keepValues action={action} submit="Save" results={accountMessages('en').results}>
        <input name="name" defaultValue="Old" />
        <select name="theme" defaultValue="dark">
          <option>light</option>
          <option>dark</option>
        </select>
      </ActionForm>,
    ),
  );
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const field = (name: string) => host.querySelector(`[name=${name}]`) as HTMLInputElement | HTMLSelectElement;
const button = () => host.querySelector('button') as HTMLButtonElement;
const submit = () => act(async () => button().click());

it.each(['saved', 'failed'] as const)('keeps what the student chose when the result is "%s", so the next save sends it again', async (result) => {
  field('name').value = 'New';
  field('theme').value = 'light';
  await submit();
  await act(async () => finish({ result }));
  expect([field('name').value, field('theme').value]).toEqual(['New', 'light']);
  await submit();
  expect(Object.fromEntries(action.mock.calls[1]?.[1] ?? [])).toEqual({ name: 'New', theme: 'light' });
  await act(async () => finish({}));
});

it('keeps the focus on the button while saving, and sends once', async () => {
  button().focus();
  await submit();
  await submit();
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(button());
  await act(async () => finish({ result: 'saved' }));
  expect(action).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(button());
});
