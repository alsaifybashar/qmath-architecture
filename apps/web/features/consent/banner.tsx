'use client';

import { usePathname } from 'next/navigation';
import { useEffect, useId, useRef, useState } from 'react';
import type { Locale } from '../../i18n/config';
import { getMessages } from '../../i18n/messages';
import { getConsent, hashText, loadServerConsent, POLICY_VERSION, setConsent, syncConsent, unsyncedHash, type Consent } from './consent';
import { consentMessages } from './messages';

type Choice = Pick<Consent, 'analytics' | 'deviceSignals' | 'marketingEmail'>;

/**
 * The consent banner (README §11.3, PRV-01). Shown until the student chooses; "Essential only" is as easy as "Accept
 * all". A choice applies on this device at once and is recorded in the profile ledger when signed in, or after
 * sign-in in the same browser session. "Privacy settings" reopens it, so consent can be withdrawn at any time.
 */
export function ConsentBanner({ locale, trackingPaused = false }: { locale: Locale; trackingPaused?: boolean }) {
  const m = consentMessages(locale);
  const { legal } = getMessages(locale);
  const id = useId();
  const [open, setOpen] = useState(false);
  const [customising, setCustomising] = useState(false);
  const [choice, setChoice] = useState<Choice>({ analytics: false, deviceSignals: false, marketingEmail: false });

  const pathname = usePathname();
  const heading = useRef<HTMLHeadingElement>(null);
  const footer = useRef<HTMLParagraphElement>(null);
  const moveFocus = useRef(false);

  // A choice made before sign-in is sent again on each navigation until the ledger takes it; sign-in is a soft
  // navigation, so this is what records it on first sign-in (README §11.3).
  useEffect(() => {
    const stored = getConsent();
    const hash = unsyncedHash();
    if (stored && hash !== undefined) void syncConsent(stored, hash);
  }, [pathname]);

  // The pressed button is gone after every step, so the focus goes on to what replaces it: around "Privacy
  // settings" and not on it, or Space to scroll would open the banner again. Not when the banner opens by itself.
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    if (open) heading.current?.focus();
    else footer.current?.focus({ preventScroll: true });
  }, [open, customising]);

  // The signed-in student's ledger wins over this device's copy, which may be another student's on a shared computer.
  useEffect(() => {
    if (unsyncedHash() !== undefined) return;
    let live = true;
    void loadServerConsent().then((server) => {
      if (!live) return;
      if (server === 'none' || (server === undefined && !getConsent())) setOpen(true);
      else if (server) setConsent(server);
    });
    return () => {
      live = false;
    };
  }, []);

  async function decide(next: Choice) {
    const activeChoices = trackingPaused ? { ...next, analytics: false, deviceSignals: false } : next;
    const consent: Consent = { ...activeChoices, policyVersion: POLICY_VERSION };
    setConsent(consent);
    moveFocus.current = true;
    setOpen(false);
    setCustomising(false);
    const shown = Object.values(m).filter((v) => typeof v === 'string');
    const hash = await hashText([...shown, POLICY_VERSION].join('\n')).catch(() => POLICY_VERSION);
    await syncConsent(consent, hash);
  }

  function reopen() {
    const current = getConsent();
    if (current) setChoice({ analytics: current.analytics, deviceSignals: current.deviceSignals, marketingEmail: current.marketingEmail });
    setCustomising(true);
    moveFocus.current = true;
    setOpen(true);
  }

  if (!open) {
    return (
      <p ref={footer} tabIndex={-1} className="qm-consent-footer">
        <button type="button" className="qm-link-button" onClick={reopen}>
          {m.settings}
        </button>
      </p>
    );
  }
  const toggles = [
    ['analytics', m.analytics, m.analyticsHint],
    ['deviceSignals', m.deviceSignals, m.deviceSignalsHint],
    ['marketingEmail', m.marketingEmail, undefined],
  ] as const;
  const availableToggles = trackingPaused ? toggles.filter(([key]) => key === 'marketingEmail') : toggles;
  return (
    <section className="qm-consent" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`} ref={heading} tabIndex={-1}>
        {m.heading}
      </h2>
      <p>{trackingPaused ? m.trackingPaused : m.body}</p>
      <p>{m.essentialNote}</p>
      <p>
        {legal.bannerLinks} <a href={`/${locale}/privacy`}>{legal.privacy}</a> · <a href={`/${locale}/cookies`}>{legal.cookies}</a>
      </p>
      {customising ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void decide(choice);
          }}
        >
          {availableToggles.map(([key, label, hint]) => (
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
          {trackingPaused ? null : (
            <button type="button" onClick={() => void decide({ analytics: true, deviceSignals: true, marketingEmail: false })}>
              {m.acceptAll}
            </button>
          )}
          <button type="button" onClick={() => void decide({ analytics: false, deviceSignals: false, marketingEmail: false })}>
            {m.essentialOnly}
          </button>
          <button type="button" onClick={() => ((moveFocus.current = true), setCustomising(true))}>
            {m.choose}
          </button>
        </p>
      )}
    </section>
  );
}
