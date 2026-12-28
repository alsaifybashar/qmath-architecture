import type { Locale } from '../../../i18n/config';
import type { Island } from '../layout';
import { archiveMessages } from './messages';
import { reviewHref } from './weeks';

/** The review that is waiting, or nothing. `week` is `reviewWeek` of `GET /api/gamification/v1/island`. */
export function ReviewLink({ week, locale }: { week: Island['reviewWeek']; locale: Locale }) {
  const a = archiveMessages(locale);
  return week === undefined ? null : (
    <section className="qm-card">
      <h2>{a.waitingHeading}</h2>
      <p>{a.waiting}</p>
      <p className="qm-actions">
        <a className="qm-button qm-button-secondary" href={reviewHref(locale, week)}>
          {a.openReview}
        </a>
      </p>
    </section>
  );
}
