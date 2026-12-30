'use client';

/** Above the console layout, so it catches the gate itself. Shown when the identity check cannot answer (database or audit down): fail closed, offer a retry. */
export default function ConsoleError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div role="alert" className="qa-page">
      <p lang="en">The admin console is unavailable right now.</p>
      <p lang="sv">Adminkonsolen är inte tillgänglig just nu.</p>
      <button type="button" onClick={reset}>
        <span lang="en">Try again</span> / <span lang="sv">Försök igen</span>
      </button>
    </div>
  );
}
