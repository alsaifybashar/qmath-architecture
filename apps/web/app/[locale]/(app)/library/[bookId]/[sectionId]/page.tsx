import localFont from 'next/font/local';
import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../../../components/shell/page-metadata';
import { libraryMessages } from '../../../../../../features/library/messages';
import { SectionView } from '../../../../../../features/library/reader';
import { studentId } from '../../../../../../features/practice/student-id';
import { isLocale } from '../../../../../../i18n/config';

/** The titles of a book (ADR-0071). Only here, so that no other page loads it. */
const newsreader = localFont({ src: '../../../../../../design/fonts/newsreader-latin-400.woff2', weight: '400', variable: '--qm-font-newsreader', display: 'swap' });

export const generateMetadata = pageMetadata((locale) => libraryMessages(locale).heading);

/** Static files only: this page never calls a module API to render (CLAUDE.md §2.10). The student's marks come after the text. */
export default async function SectionPage({ params }: { params: Promise<{ locale: string; bookId: string; sectionId: string }> }) {
  const { locale, bookId, sectionId } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <div className={`qm-reading ${newsreader.variable}`}>
      <SectionView locale={locale} bookId={bookId} sectionId={sectionId} owner={await studentId()} />
    </div>
  );
}
