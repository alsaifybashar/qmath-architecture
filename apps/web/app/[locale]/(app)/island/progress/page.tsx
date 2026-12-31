import { notFound } from 'next/navigation';
import '../../../../../features/island/progress/progress.css';
import { pageMetadata } from '../../../../../components/shell/page-metadata';
import { PageTop } from '../../../../../components/shell/page-top';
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
      <PageTop heading={m.heading} back={{ href: `/${locale}/island`, label: m.back }} />
      <ProgressPage locale={locale} />
    </>
  );
}
