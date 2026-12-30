import type { Locale } from '../../i18n/config';
import type { Messages } from '../../i18n/messages';
import './account-links.css';

/** For visitors, in the site header. The app shell has its own ways in, so the stylesheet hides these next to its menu. */
export function AccountLinks({ locale, messages }: { locale: Locale; messages: Messages['home'] }) {
  return (
    <div className="qm-account-links">
      <a href={`/${locale}/sign-in`}>{messages.signIn}</a>
      <a className="qm-button" href={`/${locale}/sign-up`}>
        {messages.createAccount}
      </a>
    </div>
  );
}
