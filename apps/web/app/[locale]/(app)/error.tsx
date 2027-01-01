'use client';

import { useParams, useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { shellMessages } from '../../../components/shell/messages';
import { DEFAULT_LOCALE, isLocale } from '../../../i18n/config';

/** README §9: a failing section collapses to this notice; the shell and its navigation stay up. */
export default function SectionError({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  // `reset` alone shows the same server answer again.
  const tryAgain = () =>
    startTransition(() => {
      router.refresh();
      reset();
    });
  const { locale } = useParams<{ locale: string }>();
  const { errorHeading, errorBody, retry } = shellMessages(isLocale(locale) ? locale : DEFAULT_LOCALE);
  return (
    <div role="alert" className="qm-notice">
      <h2>{errorHeading}</h2>
      <p>{errorBody}</p>
      <button type="button" onClick={tryAgain}>
        {retry}
      </button>
    </div>
  );
}
