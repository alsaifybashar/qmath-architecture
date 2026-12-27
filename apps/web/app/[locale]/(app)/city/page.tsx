import { notFound, redirect } from 'next/navigation';
import { sectionHref } from '../../../../components/shell/sections';
import { isLocale } from '../../../../i18n/config';

/** Old links and notifications lead here; the island took the place of the city (ADR-0059). */
export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  redirect(sectionHref(locale, 'island'));
}
