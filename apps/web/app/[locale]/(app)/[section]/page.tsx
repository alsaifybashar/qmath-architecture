import { notFound } from 'next/navigation';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { shellMessages } from '../../../../components/shell/messages';
import { sectionByKey } from '../../../../components/shell/sections';
import { isLocale } from '../../../../i18n/config';

/** One page per section until its feature lands; a feature's own page (e.g. `(app)/exams/page.tsx`) takes precedence. */
export default async function SectionPage({ params }: { params: Promise<{ locale: string; section: string }> }) {
  const { locale, section } = await params;
  const entry = sectionByKey(section);
  if (!isLocale(locale) || entry === undefined) notFound();
  const { sections, comingSoon, maintenanceHeading, maintenanceBody } = shellMessages(locale);
  return (
    <>
      <h1>{sections[entry.key]}</h1>
      <ModuleGate module={entry.module} locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        <p>{comingSoon}</p>
      </ModuleGate>
    </>
  );
}
