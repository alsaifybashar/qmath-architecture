'use client';

/** A row of buttons of which one is chosen. `busy` keeps the keyboard focus, which `disabled` would drop. */
export function Choices<T extends number>({ label, values, chosen, name, busy = false, onChoose }: { label: string; values: readonly T[]; chosen: T; name: (value: T) => string; busy?: boolean; onChoose: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="qm-focus-choices">
      {values.map((value) => (
        <button key={value} type="button" aria-label={name(value)} aria-pressed={value === chosen} aria-disabled={busy} onClick={() => busy || onChoose(value)}>
          {value}
        </button>
      ))}
    </div>
  );
}
