import { sessionAccessToken } from '@qmath/authz';
import { notFound } from 'next/navigation';
import '../../features/home/home.css';
import { Pip } from '../../components/mascot/pip';
import { IslandGrowth } from '../../features/home/island-growth';
import { Play } from '../../features/home/play';
import { SampleExercise } from '../../features/home/sample';
import { SlopeExplorer } from '../../features/home/slope-explorer';
import { ClosingShapes, StepArt } from '../../features/home/step-art';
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
        <div className="qm-home-play">
          <Pip pose="wave" size={88} />
          <SlopeExplorer m={home.slope} locale={locale} />
        </div>
      </div>
      <IslandGrowth m={home.island} />
      <section className="qm-home-section" aria-labelledby="steps-heading">
        <h2 id="steps-heading">{home.stepsHeading}</h2>
        <ol className="qm-card-grid qm-home-steps">
          {home.points.map(({ title, text }, i) => (
            <li key={title} className="qm-card">
              <Play className="qm-step-art">
                <StepArt step={i} />
              </Play>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ol>
      </section>
      <div className="qm-home-band qm-home-turn">
        <div>
          <h2>{home.turn.heading}</h2>
          <p>{home.turn.text}</p>
        </div>
        <SampleExercise m={home.sample} signUpHref={signedIn ? undefined : `/${locale}/sign-up`} />
      </div>
      <section className="qm-home-section" aria-labelledby="facts-heading">
        <h2 id="facts-heading">{home.factsHeading}</h2>
        <ul className="qm-home-facts">
          {home.facts.map(({ title, text }) => (
            <li key={title}>
              <h3>{title}</h3>
              <p>{text}</p>
            </li>
          ))}
        </ul>
      </section>
      <section className="qm-home-band qm-home-closing" aria-labelledby="closing-heading">
        <ClosingShapes />
        <Play className="qm-home-pip">
          <Pip pose="cheer" size={88} />
        </Play>
        <h2 id="closing-heading">{home.closing.heading}</h2>
        <p>{home.closing.text}</p>
        <a className="qm-button qm-button-secondary" href={signedIn ? homePath(locale) : `/${locale}/sign-up`}>
          {signedIn ? home.dashboard : home.closing.button}
        </a>
      </section>
    </div>
  );
}
