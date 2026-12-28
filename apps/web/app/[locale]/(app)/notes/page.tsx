import { notFound } from 'next/navigation';
import { pageMetadata } from '../../../../components/shell/page-metadata';
import { noteMessages } from '../../../../features/notes/messages';
import '../../../../features/notes/notes.css';
import { NotesView } from '../../../../features/notes/notes-view';
import { studentId } from '../../../../features/practice/student-id';
import { isLocale } from '../../../../i18n/config';

export const generateMetadata = pageMetadata((locale) => noteMessages(locale).pageTitle);

/** The student's notes and bookmarks in all lessons (README §5.2). */
export default async function NotesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <>
      <h1>{noteMessages(locale).pageTitle}</h1>
      <NotesView locale={locale} owner={await studentId()} />
    </>
  );
}
