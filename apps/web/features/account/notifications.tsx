'use client';

import { useEffect, useState } from 'react';
import type { AccountMessages } from './messages';
import { SHOWN_KINDS, loadPreferences, savePreferences, type Choices } from './notification-preferences';

type Messages = Pick<
  AccountMessages,
  'notificationsHeading' | 'notificationsLead' | 'notificationsLoading' | 'notificationsUnavailable' | 'notificationKinds' | 'notificationsSave' | 'results'
>;

/** Loads in the browser, so the account page neither waits for the notifications module nor fails with it. */
export function NotificationSettings({ m }: { m: Messages }) {
  const [choices, setChoices] = useState<Choices | 'loading' | 'unavailable'>('loading');
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<'saved' | 'unavailable' | 'failed'>();

  useEffect(() => {
    void loadPreferences().then((r) => setChoices(r.ok ? r.body : 'unavailable'));
  }, []);

  async function save(next: Choices) {
    setSaving(true);
    setResult(undefined);
    const r = await savePreferences(next);
    setSaving(false);
    setResult(r.ok ? 'saved' : r.problem.status === 503 ? 'unavailable' : 'failed');
  }

  return (
    <section className="qm-panel" aria-labelledby="notifications-heading">
      <h2 id="notifications-heading">{m.notificationsHeading}</h2>
      {typeof choices === 'string' ? (
        <p role="status">{choices === 'loading' ? m.notificationsLoading : m.notificationsUnavailable}</p>
      ) : (
        <>
          <p id="notifications-lead">{m.notificationsLead}</p>
          <form
            className="qm-form"
            aria-labelledby="notifications-heading"
            aria-describedby="notifications-lead"
            onSubmit={(e) => {
              e.preventDefault();
              if (!saving) void save(choices);
            }}
          >
            {SHOWN_KINDS.map((kind) => (
              <label key={kind} className="qm-check">
                <input
                  type="checkbox"
                  checked={choices[kind]}
                  disabled={saving}
                  onChange={(e) => {
                    setResult(undefined);
                    setChoices({ ...choices, [kind]: e.target.checked });
                  }}
                />
                {m.notificationKinds[kind]}
              </label>
            ))}
            <button type="submit" aria-disabled={saving}>
              {m.notificationsSave}
            </button>
            {result === undefined ? null : <p role={result === 'saved' ? 'status' : 'alert'}>{m.results[result]}</p>}
          </form>
        </>
      )}
    </section>
  );
}
