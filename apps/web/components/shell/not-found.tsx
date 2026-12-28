import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { DEFAULT_LOCALE, LOCALE_HEADER, isLocale } from '../../i18n/config';
import { Pip } from '../mascot/pip';
import { shellMessages } from './messages';
import { pageTitle } from './page-metadata';
import './pip-card.css';

/** Next gives a not-found page no params, so the locale comes from the middleware's header. */
async function requestedLocale() {
  const locale = (await headers()).get(LOCALE_HEADER);
  return isLocale(locale) ? locale : DEFAULT_LOCALE;
}

export async function notFoundMetadata(): Promise<Metadata> {
  return { title: pageTitle(shellMessages(await requestedLocale()).notFoundHeading) };
}

export async function NotFound() {
  const locale = await requestedLocale();
  const m = shellMessages(locale);
  return (
    <div className="qm-pip-card">
      <Pip pose="sad" />
      <h1>{m.notFoundHeading}</h1>
      <p>{m.notFoundBody}</p>
      <a className="qm-button" href={`/${locale}`}>
        {m.backHome}
      </a>
    </div>
  );
}
