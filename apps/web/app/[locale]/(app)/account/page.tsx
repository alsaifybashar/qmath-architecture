import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import '../../../../features/account/account.css';
import { THEMES } from '../../../../design/theme';
import { LOCALES, isLocale } from '../../../../i18n/config';
import { GET as listExports } from '../../../api/profile/v1/me/exports/route';
import { GET as getMe } from '../../../api/profile/v1/me/route';
import { changePassword, deleteAccount, removeTotp, saveProfile } from '../../../../features/account/actions';
import { DataExport } from '../../../../features/account/data-export';
import type { ExportPage } from '../../../../features/account/exports';
import { PersonFields, StudyFields } from '../../../../features/account/details-fields';
import { ActionForm, NewPasswordFields, TotpSetup } from '../../../../features/account/forms';
import { accountMessages } from '../../../../features/account/messages';
import { shownTheme } from '../../../../features/account/profile-theme';
import { NotificationSettings } from '../../../../features/account/notifications';
import { ForgetOnSubmit, SignOut } from '../../../../features/account/sign-out';
import { accountPath, callRoute, requireSignedIn } from '../../../../features/account/session';
import { studyMapOn } from '../../../../features/study-map/enabled';
import { SharingSetting } from '../../../../features/study-map/sharing-setting';

export const generateMetadata = pageMetadata((locale) => accountMessages(locale).accountHeading);

export default async function AccountPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ saved?: string }> }) {
  const [{ locale }, { saved }] = await Promise.all([params, searchParams]);
  if (!isLocale(locale)) notFound();
  const factors = await requireSignedIn(locale);
  const [me, exports] = await Promise.all([
    callRoute(getMe, 'GET', '/api/profile/v1/me'),
    callRoute(listExports, 'GET', '/api/profile/v1/me/exports'),
  ]);
  const m = accountMessages(locale);
  const profile = me.status === 200 ? me.body : undefined;
  const value = (key: string) => (typeof profile?.[key] === 'string' ? profile[key] : undefined);
  const timezone = value('timezone') ?? 'Europe/Stockholm';
  const zones = Intl.supportedValuesOf('timeZone');
  const theme = await shownTheme();
  const totp = factors[0];
  const localeField = <input type="hidden" name="locale" value={locale} />;

  return (
    <div className="qm-account">
      <h1>{m.accountHeading}</h1>

      <section className="qm-panel" aria-labelledby="profile-heading">
        <h2 id="profile-heading">{m.profileHeading}</h2>
        {profile === undefined ? (
          <p role="status">{m.results[me.status === 503 ? 'unavailable' : 'failed']}</p>
        ) : (
          <ActionForm keepValues action={saveProfile} submit={m.save} results={m.results} initial={saved === '1' ? { result: 'saved' } : {}}>
            {localeField}
            <label htmlFor="displayName">{m.displayName}</label>
            {/* A stored name can be changed, not removed: the API keeps it when none is sent. Without a name it is "". */}
            <input id="displayName" name="displayName" maxLength={80} autoComplete="nickname" defaultValue={value('displayName')} required={Boolean(value('displayName'))} />
            <PersonFields m={m} values={profile} required={Boolean(profile['firstName'])} />
            <StudyFields m={m} values={profile} required={Boolean(profile['firstName'])} />
            <label htmlFor="language">{m.language}</label>
            <select id="language" name="language" defaultValue={value('locale') ?? locale}>
              {LOCALES.map((l) => (
                <option key={l} value={l} lang={l}>
                  {accountMessages(l).languageName}
                </option>
              ))}
            </select>
            <label htmlFor="theme">{m.theme}</label>
            <select id="theme" name="theme" defaultValue={theme}>
              {THEMES.map((t) => (
                <option key={t} value={t}>
                  {m.themes[t]}
                </option>
              ))}
            </select>
            <label htmlFor="timezone">{m.timezone}</label>
            <select id="timezone" name="timezone" defaultValue={timezone}>
              {(zones.includes(timezone) ? zones : [timezone, ...zones]).map((z) => (
                <option key={z}>{z}</option>
              ))}
            </select>
          </ActionForm>
        )}
      </section>

      <section id="password" className="qm-panel" aria-labelledby="password-heading">
        <h2 id="password-heading">{m.passwordHeading}</h2>
        <ActionForm action={changePassword} submit={m.changePassword} results={m.results}>
          <NewPasswordFields id="new-password" label={m.newPassword} m={m} />
        </ActionForm>
      </section>

      <section className="qm-panel qm-quiet" aria-labelledby="totp-heading">
        <h2 id="totp-heading">{m.totpHeading}</h2>
        {totp === undefined ? (
          <>
            <p>{m.totpOff}</p>
            <TotpSetup locale={locale} next={accountPath(locale)} m={m} />
          </>
        ) : (
          <>
            <p>{m.totpOn}</p>
            <ActionForm action={removeTotp} submit={m.totpRemove} results={m.results}>
              {localeField}
              <input type="hidden" name="factorId" value={totp.id} />
            </ActionForm>
          </>
        )}
      </section>

      <NotificationSettings m={m} />

      {studyMapOn() ? <SharingSetting locale={locale} /> : null}

      <section id="exports" className="qm-panel qm-quiet" aria-labelledby="exports-heading">
        <h2 id="exports-heading">{m.exportHeading}</h2>
        <p>{m.exportLead}</p>
        {/* shortcut: shows the newest 20 requests (one page); follow nextCursor if students keep more. */}
        <DataExport locale={locale} timeZone={timezone} initial={exports.status === 200 ? ((exports.body as unknown as ExportPage).items ?? []) : []} listFailed={exports.status !== 200} m={m} />
      </section>

      <SignOut label={m.signOut} />

      <section className="qm-panel qm-account-delete" aria-labelledby="delete-heading">
        <h2 id="delete-heading">{m.deleteHeading}</h2>
        <p>{m.deleteLead}</p>
        <ForgetOnSubmit>
          <ActionForm action={deleteAccount} submit={m.deleteButton} results={m.results}>
            {localeField}
            <label htmlFor="confirm">{m.deleteConfirm}</label>
            <input id="confirm" name="confirm" autoComplete="off" pattern="DELETE" required />
          </ActionForm>
        </ForgetOnSubmit>
      </section>
    </div>
  );
}
