import { notFound } from 'next/navigation';
import 'katex/dist/katex.min.css';
import '../../../../features/tutor/tutor.css';
import { ModuleGate } from '../../../../components/shell/module-gate';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { shellMessages } from '../../../../components/shell/messages';
import { contextFrom } from '../../../../features/tutor/api';
import { tutorMessages } from '../../../../features/tutor/messages';
import { TutorPanel } from '../../../../features/tutor/views';
import { isLocale } from '../../../../i18n/config';

type Search = Record<string, string | string[] | undefined>;

export const generateMetadata = pageMetadata((locale) => tutorMessages(locale).heading);

/** The tutor for the lesson or exercise named in the query, e.g. `?contextType=lesson&contextId=…&lessonVersion=12`. */
export default async function TutorPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<Search> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const context = contextFrom(await searchParams);
  const { maintenanceHeading, maintenanceBody } = shellMessages(locale);
  const m = tutorMessages(locale);
  return (
    <>
      <h1>{m.heading}</h1>
      <ModuleGate module="tutor" locale={locale} messages={{ maintenanceHeading, maintenanceBody }}>
        {context ? <TutorPanel locale={locale} context={context} /> : <p>{m.noContext}</p>}
      </ModuleGate>
    </>
  );
}
