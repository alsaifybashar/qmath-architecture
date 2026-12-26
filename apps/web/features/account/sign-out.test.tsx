import { afterEach, expect, it, vi } from 'vitest';
import { saveLocal, unsentScope } from '../exams/answers';
import { ForgetOnSubmit, SignOut } from './sign-out';

afterEach(() => vi.unstubAllGlobals());

/** Like a browser's Storage: the entries are its own enumerable keys. */
function browserStorage(entries: Record<string, string>) {
  const own = (name: string, value: unknown) => ({ [name]: { value, enumerable: false } });
  return Object.create({}, {
    ...Object.fromEntries(Object.entries(entries).map(([k, value]) => [k, { value, enumerable: true, configurable: true, writable: true }])),
    ...own('getItem', function (this: Record<string, string>, k: string) { return this[k] ?? null; }),
    ...own('setItem', function (this: Record<string, string>, k: string, v: string) { this[k] = v; }),
    ...own('removeItem', function (this: object, k: string) { Reflect.deleteProperty(this, k); }),
  }) as Storage;
}

it.each([
  ['signing out', () => SignOut({ label: 'Sign out' }).props.onSubmit],
  ['deleting the account', () => ForgetOnSubmit({ children: null }).props.onSubmit],
])('%s clears the waiting lessons and every answer draft and set on this device', (_, handler) => {
  const storage = browserStorage({ 'qm:progress': '[]', 'qm:exam:exercise:U:E': '{}', 'qm:exam:practice:C:T': '{}', 'qm:consent': 'x' });
  vi.stubGlobal('localStorage', storage);
  saveLocal(unsentScope('A'), { Q: { text: '5' } });
  saveLocal('A', { Q: { text: '5' } });
  expect(Object.keys(storage)).toHaveLength(6);
  handler()();
  expect(Object.keys(storage)).toEqual(['qm:consent']);
});
