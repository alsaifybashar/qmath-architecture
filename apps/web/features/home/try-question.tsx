'use client';

import { useRef, useState, type ReactNode } from 'react';
import { Pip } from '../../components/mascot/pip';
import type { Messages } from '../../i18n/messages';

const OPTIONS = ['5', '6', '7', '9'];
const RIGHT = '7';

/** One question that is checked in the browser. Nothing is sent or stored, so it works with every backend down. */
export function TryQuestion({ m, question, solution, signUpHref }: { m: Messages['home']['sample']; question: ReactNode; solution: ReactNode; signUpHref?: string | undefined }) {
  const [picked, setPicked] = useState<string>();
  const [checked, setChecked] = useState<string>();
  const [open, setOpen] = useState(false);
  const right = checked === RIGHT;
  const idle = picked === undefined || picked === checked;
  const result = useRef<HTMLDivElement>(null);

  return (
    <section className="qm-card qm-try" aria-labelledby="try-heading">
      <h2 id="try-heading">{m.heading}</h2>
      <fieldset>
        <legend>
          {m.task} {question}
        </legend>
        <div className="qm-try-options">
          {OPTIONS.map((o) => (
            <label key={o} className="qm-try-option">
              <input type="radio" name="try" value={o} checked={picked === o} onChange={() => {
                if (right) return;
                setPicked(o);
                setOpen(false);
                setChecked(undefined);
              }} />
              <span>{o}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div ref={result} tabIndex={-1} role="status" className="qm-try-feedback" data-result={checked === undefined ? undefined : right ? 'right' : 'wrong'}>
        {checked !== undefined && (
          <>
            <Pip pose={right ? 'cheer' : 'idle'} size={64} />
            <div>
              <strong>{right ? `✓ ${m.correctTitle}` : `✗ ${m.wrongTitle}`}</strong>
              {!right && <p>{m.wrongHint}</p>}
            </div>
          </>
        )}
      </div>
      {!right && (
        <div className="qm-actions">
          <button type="button" aria-disabled={idle} className="qm-button" onClick={() => {
              if (idle) return;
              setChecked(picked);
              if (picked === RIGHT) setTimeout(() => result.current?.focus());
            }}>
            {m.check}
          </button>
          {checked !== undefined && (
            <button type="button" className="qm-button-secondary" aria-expanded={open} onClick={() => setOpen(!open)}>
              {m.showSolution}
            </button>
          )}
        </div>
      )}
      {(open || right) && (
        <p className="qm-try-solution">
          {m.solution}: {solution}
        </p>
      )}
      {right && signUpHref !== undefined && (
        <div className="qm-try-save">
          <h3>{m.saveTitle}</h3>
          <p>{m.saveText}</p>
          <a className="qm-button" href={signUpHref}>
            {m.saveButton}
          </a>
        </div>
      )}
    </section>
  );
}
