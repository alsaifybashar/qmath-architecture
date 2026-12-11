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
    </>
  );
}
