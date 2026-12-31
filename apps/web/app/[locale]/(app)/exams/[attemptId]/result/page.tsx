import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../../../components/shell/page-metadata';
import { PageTop } from '../../../../../../components/shell/page-top';
import { examMessages } from '../../../../../../features/exams/messages';
import { ExamResultView } from '../../../../../../features/exams/result';
import { isLocale } from '../../../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => examMessages(locale).resultHeading);

export default async function ExamResultPage({ params }: { params: Promise<{ locale: string; attemptId: string }> }) {
  const { locale, attemptId } = await params;
  if (!isLocale(locale)) notFound();
  const m = examMessages(locale);
  return (
    <>
      <PageTop heading={m.resultHeading} back={{ href: `/${locale}/exams`, label: m.backToExams }} />
      <ExamResultView locale={locale} attemptId={attemptId} />
    </>
  );
}
