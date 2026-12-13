'use client';

import { useEffect, useId, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { getConsent, hashText, loadServerConsent, POLICY_VERSION, setConsent, syncConsent, unsyncedHash, type Consent } from './consent';
import { consentMessages } from './messages';

type Choice = Pick<Consent, 'analytics' | 'deviceSignals' | 'marketingEmail'>;

/**
 * The consent banner (README §11.3, PRV-01). Shown until the student chooses; "Essential only" is as easy as "Accept
 * all". A choice applies on this device at once and is recorded in the profile ledger when signed in, or on a later
 * page load after sign-in. "Privacy settings" reopens it, so consent can be withdrawn at any time.
 */
export function ConsentBanner({ locale }: { locale: Locale }) {
  const m = consentMessages(locale);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [customising, setCustomising] = useState(false);
  const [choice, setChoice] = useState<Choice>({ analytics: false, deviceSignals: false, marketingEmail: false });

  useEffect(() => {
    const stored = getConsent();
    if (stored) {
      const hash = unsyncedHash();
      if (hash !== undefined) void syncConsent(stored, hash);
      return;
    }
    let live = true;
    void loadServerConsent().then((server) => {
      if (!live) return;
      if (server) setConsent(server);
      else setOpen(true);
    });
    return () => {
      live = false;
    };
  }, []);

  async function decide(next: Choice) {
    const consent: Consent = { ...next, policyVersion: POLICY_VERSION };
    setConsent(consent);
    setOpen(false);
    setCustomising(false);
    const hash = await hashText([m.heading, m.body, m.essentialNote, POLICY_VERSION].join('\n')).catch(() => POLICY_VERSION);
    await syncConsent(consent, hash);
  }

  function reopen() {
    const current = getConsent();
    if (current) setChoice({ analytics: current.analytics, deviceSignals: current.deviceSignals, marketingEmail: current.marketingEmail });
    setCustomising(true);
    setOpen(true);
  }

  if (!open) {
    return (
      <footer className="qm-consent-footer">
        <button type="button" className="qm-link-button" onClick={reopen}>
          {m.settings}
        </button>
      </footer>
    );
  }
  const toggles = [
    ['analytics', m.analytics, m.analyticsHint],
    ['deviceSignals', m.deviceSignals, m.deviceSignalsHint],
    ['marketingEmail', m.marketingEmail, undefined],
  ] as const;
  return (
    <section className="qm-consent" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>{m.heading}</h2>
      <p>{m.body}</p>
      <p>{m.essentialNote}</p>
      {customising ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void decide(choice);
          }}
        >
          {toggles.map(([key, label, hint]) => (
            <p key={key}>
              <label>
                <input type="checkbox" checked={choice[key]} onChange={(e) => setChoice((c) => ({ ...c, [key]: e.target.checked }))} aria-describedby={hint ? `${id}-${key}` : undefined} /> {label}
              </label>
              {hint ? (
                <>
                  <br />
                  <small id={`${id}-${key}`}>{hint}</small>
                </>
              ) : null}
            </p>
          ))}
          <button type="submit">{m.save}</button>
        </form>
      ) : (
        <p className="qm-consent-actions">
          <button type="button" onClick={() => void decide({ analytics: true, deviceSignals: true, marketingEmail: false })}>
            {m.acceptAll}
          </button>
          <button type="button" onClick={() => void decide({ analytics: false, deviceSignals: false, marketingEmail: false })}>
            {m.essentialOnly}
          </button>
          <button type="button" onClick={() => setCustomising(true)}>
            {m.choose}
          </button>
        </p>
      )}
    </section>
  );
}
