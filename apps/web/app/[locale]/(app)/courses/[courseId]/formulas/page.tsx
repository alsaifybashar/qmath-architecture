import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../../../components/shell/page-metadata';
import '../../../../../../features/formulas/formulas.css';
import { formulaMessages } from '../../../../../../features/formulas/messages';
import { FormulaSheetView } from '../../../../../../features/formulas/views';
import { isLocale } from '../../../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => formulaMessages(locale).heading);

export default async function FormulasPage({ params }: { params: Promise<{ locale: string; courseId: string }> }) {
  const { locale, courseId } = await params;
  if (!isLocale(locale)) notFound();
  return <FormulaSheetView locale={locale} courseId={courseId} />;
}
