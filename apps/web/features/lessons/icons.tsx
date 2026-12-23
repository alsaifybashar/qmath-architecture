/** Decorative: always beside a word that says the same. */
export function TickIcon() {
  return (
    <svg className="qm-mark" aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <circle cx="10" cy="10" r="9.2" fill="var(--qm-good)" />
      <path d="M5.8 10.3l2.9 2.9 5.6-6" stroke="var(--qm-primary-text)" strokeWidth="1.8" />
    </svg>
  );
}

export function CrossIcon() {
  return (
    <svg className="qm-mark" aria-hidden="true" viewBox="0 0 20 20" fill="none">
      <circle cx="10" cy="10" r="9.2" fill="var(--qm-bad)" />
      <path d="M6.7 6.7l6.6 6.6M13.3 6.7l-6.6 6.6" stroke="var(--qm-primary-text)" strokeWidth="1.8" />
    </svg>
  );
}
