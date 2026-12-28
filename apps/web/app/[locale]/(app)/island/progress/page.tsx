import { notFound } from 'next/navigation';
import '../../../../../features/island/progress/progress.css';
import { pageMetadata } from '../../../../../components/shell/page-metadata';
import { progressMessages } from '../../../../../features/island/progress/messages';
import { ProgressPage } from '../../../../../features/island/progress/progress-page';
import { isLocale } from '../../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => progressMessages(locale).heading);

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const m = progressMessages(locale);
  return (
    <>
      <h1>{m.heading}</h1>
      <p className="qm-actions qm-progress-back">
        <a href={`/${locale}/island`}>{m.back}</a>
      </p>
      <ProgressPage locale={locale} />
    </>
  );
}
