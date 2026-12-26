'use client';

import type { ReactNode } from 'react';
import { clearAllLocal } from '../exams/answers';
import { clearQueue } from '../lessons/save-queue';

const forget = () => {
  clearQueue();
  clearAllLocal();
};

/**
 * Lessons waiting to be saved and unsent answers leave the device with the student.
 * shortcut: a form sent before hydration skips this; the next student who opens a course deletes the lesson entry, unsent, and on a page with exercises the answers and sets. Exam drafts stay.
 */
export function SignOut({ label }: { label: string }) {
  return (
    <form method="post" action="/auth/signout" className="qm-quiet qm-account-signout" onSubmit={forget}>
      <button type="submit">{label}</button>
    </form>
  );
}

/** Around the delete form. On submit, because a deletion signs out and may leave the page before its result shows. */
export function ForgetOnSubmit({ children }: { children: ReactNode }) {
  return <div onSubmit={forget}>{children}</div>;
}
