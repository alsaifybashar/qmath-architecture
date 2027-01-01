import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../../components/shell/page-metadata';
import { libraryMessages } from '../../../../../features/library/messages';
import { BookView } from '../../../../../features/library/views';
import { isLocale } from '../../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => libraryMessages(locale).heading);

export default async function BookPage({ params }: { params: Promise<{ locale: string; bookId: string }> }) {
  const { locale, bookId } = await params;
  if (!isLocale(locale)) notFound();
  return <BookView locale={locale} bookId={bookId} />;
}
