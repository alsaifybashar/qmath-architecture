'use client';

import type { Locale } from '../../i18n/config';
import type { Messages } from '../../i18n/messages';
import { ModuleStatusProvider, useShown } from './module-status';

/** Pricing is an upsell: while billing is flagged off (the free launch) it has no link, like every other entry into billing. */
function Links({ locale, messages }: { locale: Locale; messages: Messages['nav'] }) {
  const billing = useShown('billing');
  return (
    <nav aria-label={messages.main} className="qm-site-links">
      <a href={`/${locale}/courses`}>{messages.courses}</a>
      {billing ? <a href={`/${locale}/pricing`}>{messages.pricing}</a> : null}
    </nav>
  );
}

export function SiteLinks(props: { locale: Locale; messages: Messages['nav'] }) {
  return (
    <ModuleStatusProvider>
      <Links {...props} />
    </ModuleStatusProvider>
  );
}
