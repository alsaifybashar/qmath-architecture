// @vitest-environment happy-dom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ActionState } from './actions';
import { accountMessages } from './messages';

let finish: (result: unknown) => void;
const wait = () => new Promise<never>((resolve) => (finish = resolve as typeof finish));
const enrolTotp = vi.fn(wait);
const requestDataExport = vi.fn(wait);
const savePreferences = vi.fn(wait);
vi.mock('./actions', () => ({ enrolTotp: () => enrolTotp(), verifyTotp: vi.fn(), requestDataExport: () => requestDataExport() }));
vi.mock('./notification-preferences', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  loadPreferences: async () => ({ ok: true, status: 200, body: {} }),
  savePreferences: () => savePreferences(),
}));
const { ActionForm, NewPasswordFields, TotpSetup } = await import('./forms');
const { DataExport } = await import('./data-export');
const { NotificationSettings } = await import('./notifications');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = accountMessages('en');
const action = vi.fn((_: ActionState, _data: FormData) => wait() as Promise<ActionState>);
let host: HTMLElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const render = (node: ReactNode) => act(async () => root.render(node));
const field = (name: string) => host.querySelector(`[name=${name}]`) as HTMLInputElement | HTMLSelectElement;
const button = () => host.querySelector('button[type=submit]') as HTMLButtonElement;
const submit = () => act(async () => button().click());

it('says while typing whether the new password is long enough and repeated, and starts over when the form is cleared', async () => {
  await render(
    <form>
      <NewPasswordFields id="p" label="New password" m={m} />
    </form>,
  );
  const type = (name: string, value: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field(name), value);
      field(name).dispatchEvent(new Event('input', { bubbles: true }));
    });
  const lines = () => [...host.querySelectorAll<HTMLElement>('.qm-rule')].map((p) => p.dataset['state']);
  expect(lines()).toEqual([undefined, 'empty']);
  await type('password', 'long-enough-pass');
  await type('repeat', 'long-enough');
  expect(lines()).toEqual(['met', 'empty']);
  expect(field('repeat').checkValidity()).toBe(false);
  await type('repeat', 'long-enouth');
  expect(lines()).toEqual(['met', 'wrong']);
  expect(field('repeat').checkValidity()).toBe(false);
  await type('repeat', 'long-enough-pass');
  expect(lines()).toEqual(['met', 'met']);
  expect(field('repeat').checkValidity()).toBe(true);
  await act(async () => host.querySelector('form')?.dispatchEvent(new Event('reset')));
  expect(lines()).toEqual([undefined, 'empty']);
});

it.each(['saved', 'failed'] as const)('keeps what the student chose when the result is "%s", so the next save sends it again', async (result) => {
  await render(
    <ActionForm keepValues action={action} submit="Save" results={m.results}>
      <input name="name" defaultValue="Old" />
      <select name="theme" defaultValue="dark">
        <option>light</option>
        <option>dark</option>
      </select>
    </ActionForm>,
  );
  field('name').value = 'New';
  field('theme').value = 'light';
  await submit();
  await act(async () => finish({ result }));
  expect([field('name').value, field('theme').value]).toEqual(['New', 'light']);
  await submit();
  expect(Object.fromEntries(action.mock.calls[1]?.[1] ?? [])).toEqual({ name: 'New', theme: 'light' });
  await act(async () => finish({}));
});

it('puts the focus on the message when the page opens with a result, after a redirect', async () => {
  await render(<ActionForm action={action} submit="Save" results={m.results} />);
  expect(document.activeElement).toBe(document.body);
  await render(<ActionForm key="redirected" action={action} submit="Save" results={m.results} initial={{ result: 'saved' }} />);
  expect(document.activeElement?.textContent).toBe(m.results.saved);
});

it.each(['passwordChanged', 'codeRejected'] as const)('clears a password or code after "%s"', async (result) => {
  await render(
    <ActionForm action={action} submit="Save" results={m.results}>
      <input name="secret" />
    </ActionForm>,
  );
  field('secret').value = 'typed';
  await submit();
  await act(async () => finish({ result }));
  expect(action.mock.calls[0]?.[1].get('secret')).toBe('typed');
  expect(field('secret').value).toBe('');
});

it.each([
  ['saved settings', <ActionForm key="a" keepValues action={action} submit="Save" results={m.results} />, action, { result: 'saved' }],
  ['a plain form', <ActionForm key="b" action={action} submit="Save" results={m.results} />, action, { result: 'failed' }],
  ['the TOTP setup', <TotpSetup key="c" locale="en" next="/en" m={m} />, enrolTotp, { failed: true }],
  ['the data export', <DataExport key="d" locale="en" timeZone="UTC" initial={[]} listFailed={false} m={m} />, requestDataExport, { result: 'exportInProgress' }],
  ['the email choices', <NotificationSettings key="e" m={m} />, savePreferences, { ok: true }],
])('keeps the focus on the button of %s while it sends, and sends once', async (_, form, send, result) => {
  await render(form);
  button().focus();
  await submit();
  await submit();
  expect(button().getAttribute('aria-disabled')).toBe('true');
  expect(document.activeElement).toBe(button());
  await act(async () => finish(result));
  expect(send).toHaveBeenCalledTimes(1);
  expect(button().getAttribute('aria-disabled')).toBe('false');
  expect(document.activeElement).toBe(button());
});
