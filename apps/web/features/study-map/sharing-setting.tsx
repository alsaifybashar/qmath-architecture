'use client';

import { useEffect, useId, useState } from 'react';
import { useShown } from '../../components/shell/module-status';
import type { Locale } from '../../i18n/config';
import { POLICY_VERSION } from '../consent/consent';
import { studyMapMessages } from './messages';
import { ask } from './presence';
import './sharing-setting.css';

/** On the account page: whether the student is counted at their university. Off until they turn it on (ADR-0070 point 3, ADR-0072). */
export function SharingSetting({ locale }: { locale: Locale }) {
  return useShown('gamification') ? <Setting locale={locale} /> : null;
}

function Setting({ locale }: { locale: Locale }) {
  const m = studyMapMessages(locale);
  const id = useId();
  const [sharing, setSharing] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState('');
  useEffect(() => {
    let live = true;
    void ask<{ share: boolean }>('/presence/sharing').then((r) => {
      if (!live) return;
      if (r.ok) setSharing(r.body.share);
      else setResult(m.shareUnknown);
    });
    return () => void (live = false);
  }, [m]);
  const change = async (on: boolean) => {
    if (saving) return;
    setSaving(true);
    setSharing(on);
    setResult('');
    const { ok } = await ask('/presence/sharing', { share: on, policyVersion: POLICY_VERSION });
    if (ok) setResult(m.shareSaved);
    else {
      // The answer can be lost after the choice was saved, so the box shows what is stored, never a guess.
      const stored = await ask<{ share: boolean }>('/presence/sharing');
      setSharing(stored.ok ? stored.body.share : undefined);
      setResult(!stored.ok ? m.shareUnknown : stored.body.share === on ? m.shareSaved : m.shareFailed);
    }
    setSaving(false);
  };
  return (
    <section id="study-map" className="qm-panel qm-quiet" aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>{m.shareHeading}</h2>
      <div className="qm-sharing">
        <input id={id} type="checkbox" disabled={sharing === undefined} checked={sharing ?? false} aria-describedby={`${id}-hint`} onChange={(event) => void change(event.target.checked)} />
        <label htmlFor={id}>{m.share}</label>
      </div>
      <p id={`${id}-hint`}>{m.shareHint}</p>
      <p role="status">{result}</p>
    </section>
  );
}
