'use client';

import { useRouter } from 'next/navigation';
import { startTransition } from 'react';

/** Above the console layout, so it catches the gate itself. Shown when the identity check cannot answer (database or audit down): fail closed, offer a retry. */
export default function ConsoleError({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  // `reset` alone shows the same server answer again.
  const retry = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  return (
    <div role="alert" className="qa-page">
      <p lang="en">The admin console is unavailable right now.</p>
      <p lang="sv">Adminkonsolen är inte tillgänglig just nu.</p>
      <button type="button" onClick={retry}>
        <span lang="en">Try again</span> / <span lang="sv">Försök igen</span>
      </button>
    </div>
  );
}
