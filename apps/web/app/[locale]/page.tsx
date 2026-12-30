import { sessionAccessToken } from '@qmath/authz';
import { notFound } from 'next/navigation';
import '../../features/home/home.css';
import { Pip } from '../../components/mascot/pip';
import { SampleExercise } from '../../features/home/sample';
import { homePath, sessionClient } from '../../features/account/session';
import { isLocale } from '../../i18n/config';
import { getMessages } from '../../i18n/messages';

/** Only picks which links to show; a session that cannot be read counts as signed out. */
async function isSignedIn(): Promise<boolean> {
  try {
    return (await sessionAccessToken(await sessionClient())) !== undefined;
  } catch {
    return false;
  }
}

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { home } = getMessages(locale);
  const signedIn = await isSignedIn();
  return (
    <div className="qm-home">
      <div className="qm-home-hero">
        <div className="qm-home-intro">
          <Pip pose="wave" size={160} />
          <h1>{home.heading}</h1>
          <p>{home.lead}</p>
          {signedIn ? (
            <p>
              <a className="qm-button" href={homePath(locale)}>
                {home.dashboard}
              </a>
            </p>
          ) : (
            <>
              <p className="qm-actions">
                <a className="qm-button" href={`/${locale}/sign-up`}>
                  {home.createAccount}
                </a>
                <a className="qm-button qm-button-secondary" href={`/${locale}/sign-in`}>
                  {home.signIn}
                </a>
              </p>
              <p className="qm-home-trust">
                <a className="qm-home-browse" href={`/${locale}/courses`}>
                  {home.browseCourses}
                </a>
                <span>{home.trust}</span>
              </p>
            </>
          )}
        </div>
      </div>
      <SampleExercise m={home.sample} signUpHref={signedIn ? undefined : `/${locale}/sign-up`} />
      <div className="qm-card-grid">
        {home.points.map(({ title, text }) => (
          <section key={title} className="qm-card">
            <h2>{title}</h2>
            <p>{text}</p>
          </section>
        ))}
      </div>
    </div>
  );
}
