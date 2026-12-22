'use client';

import { clearQueue } from '../lessons/save-queue';

/** A plain form, so it works before hydration. Lessons waiting to be saved leave the device with the student. */
export function SignOut({ label }: { label: string }) {
  return (
    <form method="post" action="/auth/signout" className="qm-quiet qm-account-signout" onSubmit={clearQueue}>
      <button type="submit">{label}</button>
    </form>
  );
}
