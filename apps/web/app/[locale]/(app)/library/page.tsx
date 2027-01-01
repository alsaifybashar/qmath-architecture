import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { libraryMessages } from '../../../../features/library/messages';
import { LibraryView } from '../../../../features/library/views';
import { studentId } from '../../../../features/practice/student-id';
import { isLocale } from '../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => libraryMessages(locale).heading);

/** The open textbooks, read in the browser from the static `/content/books/index.json` (ADR-0067). */
export default async function LibraryPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <LibraryView locale={locale} owner={await studentId()} />;
}
