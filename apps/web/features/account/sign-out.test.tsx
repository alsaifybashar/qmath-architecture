import { expect, it } from 'vitest';
import { clearQueue } from '../lessons/save-queue';
import { ForgetOnSubmit, SignOut } from './sign-out';

it('signing out and deleting the account both clear the lessons waiting on this device', () => {
  expect(SignOut({ label: 'Sign out' }).props.onSubmit).toBe(clearQueue);
  expect(ForgetOnSubmit({ children: null }).props.onSubmit).toBe(clearQueue);
});
