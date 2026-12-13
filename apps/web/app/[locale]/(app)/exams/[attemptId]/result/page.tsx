import { notFound } from 'next/navigation';
import { examMessages } from '../../../../../../features/exams/messages';
import { ExamResultView } from '../../../../../../features/exams/result';
import { isLocale } from '../../../../../../i18n/config';

export default async function ExamResultPage({ params }: { params: Promise<{ locale: string; attemptId: string }> }) {
  const { locale, attemptId } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <>
      <h1>{examMessages(locale).resultHeading}</h1>
      <ExamResultView locale={locale} attemptId={attemptId} />
    </>
  );
}
