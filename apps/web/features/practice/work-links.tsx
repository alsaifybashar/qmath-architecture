'use client';

import type { Locale } from '../../i18n/config';
import { insightMessages } from '../island/insights/messages';
import { mistakesHref } from '../mistakes/api';
import { reviewHref, startReview } from './review-set';
import './work-links.css';

/** The review and the mistakes, on pages that show without the dashboard's insights, which count them. */
export function WorkLinks({ locale, owner }: { locale: Locale; owner: string | undefined }) {
  const m = insightMessages(locale);
  return (
    <p className="qm-work-links">
      <a href={reviewHref(locale)} onClick={() => startReview(owner)}>
        {m.startReview}
      </a>
      <a href={mistakesHref(locale)}>{m.toMistakes}</a>
    </p>
  );
}
