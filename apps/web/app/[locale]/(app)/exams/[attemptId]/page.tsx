import { notFound } from 'next/navigation';
import { ExamAttempt } from '../../../../../features/exams/attempt';
import { examMessages } from '../../../../../features/exams/messages';
import { isLocale } from '../../../../../i18n/config';

/** No ModuleGate: a running attempt keeps its timer and local autosave even if exams go into maintenance. */
export default async function ExamAttemptPage({ params }: { params: Promise<{ locale: string; attemptId: string }> }) {
  const { locale, attemptId } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <>
      <h1>{examMessages(locale).heading}</h1>
      <ExamAttempt locale={locale} attemptId={attemptId} />
    </>
  );
}
