/** Mark and wordmark, drawn as shapes so they stay sharp at every size. The mark is also `app/icon.svg`. */
export function Logo() {
  return (
    <>
      <svg aria-hidden="true" className="qm-logo-mark" viewBox="0 0 32 32">
        <rect width="32" height="32" rx="8" fill="var(--qm-primary)" />
        <path d="M9 26V6h17l-4 5h-8v3.5h8l-4 5h-4V26Z" fill="var(--qm-primary-text)" />
        <circle cx="22.5" cy="23.5" r="3.5" fill="var(--qm-art-gold)" />
      </svg>
      <svg role="img" aria-label="Formla" className="qm-logo-word" viewBox="0 0 110 32" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinejoin="round">
        <path d="M3 27V5h13M3 15h10" />
        <circle cx="27" cy="19.5" r="7.25" />
        <path d="M41 27V10M41 19c0-5 3-7.5 9-7" />
        <path d="M56 27V10M56 18c0-8 12-8 12 0v9M68 18c0-8 12-8 12 0v9" />
        <path d="M87 3v24" />
        <circle cx="100" cy="19.5" r="6.75" />
        <path d="M107 10v17" />
      </svg>
    </>
  );
}
