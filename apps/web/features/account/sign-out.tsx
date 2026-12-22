'use client';

import type { ReactNode } from 'react';
import { clearQueue } from '../lessons/save-queue';

/**
 * Lessons waiting to be saved leave the device with the student.
 * shortcut: a form sent before hydration skips this; the next student who opens a course deletes the entry, unsent.
 */
export function SignOut({ label }: { label: string }) {
  return (
    <form method="post" action="/auth/signout" className="qm-quiet qm-account-signout" onSubmit={clearQueue}>
      <button type="submit">{label}</button>
    </form>
  );
}

/** Around the delete form. On submit, because a deletion signs out and may leave the page before its result shows. */
export function ForgetOnSubmit({ children }: { children: ReactNode }) {
  return <div onSubmit={clearQueue}>{children}</div>;
}
