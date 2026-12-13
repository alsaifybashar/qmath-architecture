import { notFound } from 'next/navigation';
import { CourseCatalog } from '../../../../features/lessons/views';
import { isLocale } from '../../../../i18n/config';

/** The catalogue, read in the browser from the static `/content/v1/{locale}/catalog.json` (README §5.2). */
export default async function CoursesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return <CourseCatalog locale={locale} />;
}
