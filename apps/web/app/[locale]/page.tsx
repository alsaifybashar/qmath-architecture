import { notFound } from 'next/navigation';
import { isLocale } from '../../i18n/config';
import { getMessages } from '../../i18n/messages';

export default async function HomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const { home } = getMessages(locale);
  return (
    <>
      <h1>{home.heading}</h1>
      <p>{home.lead}</p>
      <p className="qm-actions">
        <a className="qm-button" href={`/${locale}/sign-up`}>
          {home.createAccount}
        </a>
        <a className="qm-button qm-button-secondary" href={`/${locale}/sign-in`}>
          {home.signIn}
        </a>
      </p>
      <p>
        <a href={`/${locale}/courses`}>{home.browseCourses}</a>
      </p>
      <div className="qm-card-grid">
        {home.points.map(({ title, text }) => (
          <section key={title} className="qm-card">
            <h2>{title}</h2>
            <p>{text}</p>
          </section>
        ))}
      </div>
    </>
  );
}
